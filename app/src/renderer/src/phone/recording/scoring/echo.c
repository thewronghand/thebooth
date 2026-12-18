// 한 주파수 칸에서, 앱이 튼 소리가 방을 거쳐 마이크에 닿은 몫을 가중 최소제곱으로 찾는다.
// PC의 src/thebooth/echo.py `_echo` 안쪽과 같은 계산이다. 빌드: node scripts/build-echo.mjs
#define MAX_FRAMES 900
#define MAX_UNKNOWNS 64
#define EXPORT __attribute__((visibility("default")))

static float past_re[MAX_UNKNOWNS][MAX_FRAMES], past_im[MAX_UNKNOWNS][MAX_FRAMES];
static float weight[MAX_FRAMES], weighted_re[MAX_FRAMES], weighted_im[MAX_FRAMES];
static float normal_re[MAX_UNKNOWNS][MAX_UNKNOWNS], normal_im[MAX_UNKNOWNS][MAX_UNKNOWNS];
static float path_re[MAX_UNKNOWNS], path_im[MAX_UNKNOWNS];
// 들린 소리 re[frames]·im[frames], 그다음 튼 소리 채널마다 re·im
static float input[6 * MAX_FRAMES];
static float output[2 * MAX_FRAMES];

EXPORT float *input_at(void) { return input; }
EXPORT float *output_at(void) { return output; }

void *memcpy(void *to, const void *from, unsigned long size) {
  char *target = to;
  const char *source = from;
  for (unsigned long i = 0; i < size; i++) target[i] = source[i];
  return to;
}

void *memset(void *to, int value, unsigned long size) {
  char *target = to;
  for (unsigned long i = 0; i < size; i++) target[i] = value;
  return to;
}

static void fill_past(int frames, int channels, int taps) {
  for (int channel = 0; channel < channels; channel++) {
    const float *re = input + (2 + 2 * channel) * frames, *im = re + frames;
    for (int tap = 0; tap < taps; tap++) {
      int row = channel * taps + tap;
      for (int t = 0; t < tap && t < frames; t++) past_re[row][t] = past_im[row][t] = 0;
      for (int t = tap; t < frames; t++) {
        past_re[row][t] = re[t - tap];
        past_im[row][t] = im[t - tap];
      }
    }
  }
}

static void build_normal(int frames, int size) {
  const float *heard_re = input, *heard_im = input + frames;
  float trace = 0;
  for (int a = 0; a < size; a++) {
    for (int t = 0; t < frames; t++) {
      weighted_re[t] = past_re[a][t] * weight[t];
      weighted_im[t] = past_im[a][t] * weight[t];
    }
    for (int b = a; b < size; b++) {
      const float *re = past_re[b], *im = past_im[b];
      float x = 0, y = 0;
      for (int t = 0; t < frames; t++) {
        x += weighted_re[t] * re[t] + weighted_im[t] * im[t];
        y += weighted_re[t] * im[t] - weighted_im[t] * re[t];
      }
      normal_re[b][a] = x;
      normal_im[b][a] = -y;
    }
    float x = 0, y = 0;
    for (int t = 0; t < frames; t++) {
      x += weighted_re[t] * heard_re[t] + weighted_im[t] * heard_im[t];
      y += weighted_re[t] * heard_im[t] - weighted_im[t] * heard_re[t];
    }
    path_re[a] = x;
    path_im[a] = y;
    trace += normal_re[a][a];
  }
  float regularization = 1e-3f * trace / size + 1e-9f;
  for (int a = 0; a < size; a++) normal_re[a][a] += regularization;
}

// 촐레스키 분해(아래 삼각) 뒤 앞·뒤 대입
static void solve_normal(int size) {
  for (int j = 0; j < size; j++) {
    float d = normal_re[j][j];
    for (int k = 0; k < j; k++) d -= normal_re[j][k] * normal_re[j][k] + normal_im[j][k] * normal_im[j][k];
    d = __builtin_sqrtf(d > 1e-20f ? d : 1e-20f);
    normal_re[j][j] = d;
    for (int i = j + 1; i < size; i++) {
      float x = normal_re[i][j], y = normal_im[i][j];
      for (int k = 0; k < j; k++) {
        x -= normal_re[i][k] * normal_re[j][k] + normal_im[i][k] * normal_im[j][k];
        y -= normal_im[i][k] * normal_re[j][k] - normal_re[i][k] * normal_im[j][k];
      }
      normal_re[i][j] = x / d;
      normal_im[i][j] = y / d;
    }
  }
  for (int i = 0; i < size; i++) {
    float x = path_re[i], y = path_im[i];
    for (int k = 0; k < i; k++) {
      x -= normal_re[i][k] * path_re[k] - normal_im[i][k] * path_im[k];
      y -= normal_re[i][k] * path_im[k] + normal_im[i][k] * path_re[k];
    }
    path_re[i] = x / normal_re[i][i];
    path_im[i] = y / normal_re[i][i];
  }
  for (int i = size - 1; i >= 0; i--) {
    float x = path_re[i], y = path_im[i];
    for (int k = i + 1; k < size; k++) {
      x -= normal_re[k][i] * path_re[k] + normal_im[k][i] * path_im[k];
      y -= normal_re[k][i] * path_im[k] - normal_im[k][i] * path_re[k];
    }
    path_re[i] = x / normal_re[i][i];
    path_im[i] = y / normal_re[i][i];
  }
}

static void apply_path(int frames, int size) {
  float *echo_re = output, *echo_im = output + frames;
  for (int t = 0; t < frames; t++) echo_re[t] = echo_im[t] = 0;
  for (int a = 0; a < size; a++) {
    float x = path_re[a], y = path_im[a];
    const float *re = past_re[a], *im = past_im[a];
    for (int t = 0; t < frames; t++) {
      echo_re[t] += x * re[t] - y * im[t];
      echo_im[t] += x * im[t] + y * re[t];
    }
  }
}

// 남은 소리가 큰 순간(목소리)은 가볍게 본다.
static void reweigh(int frames) {
  const float *heard_re = input, *heard_im = input + frames, *echo_re = output, *echo_im = output + frames;
  float mean = 0, sum = 0;
  for (int t = 0; t < frames; t++) {
    float x = heard_re[t] - echo_re[t], y = heard_im[t] - echo_im[t];
    weight[t] = x * x + y * y;
    mean += weight[t];
  }
  mean /= frames;
  for (int t = 0; t < frames; t++) {
    weight[t] = 1 / (weight[t] + 1e-2f * mean + 1e-14f);
    sum += weight[t];
  }
  for (int t = 0; t < frames; t++) weight[t] *= frames / sum;
}

EXPORT void solve(int frames, int channels, int taps, int passes) {
  int size = channels * taps;
  fill_past(frames, channels, taps);
  for (int t = 0; t < frames; t++) weight[t] = 1;
  for (int pass = 0; pass < passes; pass++) {
    if (pass > 0) reweigh(frames);
    build_normal(frames, size);
    solve_normal(size);
    apply_path(frames, size);
  }
}
