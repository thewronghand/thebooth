export function FirstBody() {
  return <>
    <p>예상하지 못한 오류가 생겼습니다. 개발자에게 보내면 고치는 데 도움이 됩니다.</p>
    <dl className="space-y-3 rounded-xl bg-slate-50 p-4">
      <div className="space-y-1"><dt className="font-semibold">보내는 것</dt><dd className="text-slate-600">앱과 OS 버전, CPU 종류, 실행 환경, 오류의 종류·위치·시각과 하던 작업</dd><dd className="text-slate-600">그래픽카드 오류가 나면 그래픽카드 모델명, 메모리 크기, 드라이버 버전, 오류 번호</dd></div>
      <div className="space-y-1"><dt className="font-semibold">보내지 않는 것</dt><dd className="text-slate-600">곡, 가사, 파일 이름과 경로</dd></div>
    </dl>
    <p className="text-slate-600">앞으로 생기는 오류도 Sentry로 보내며, 환경 설정에서 끌 수 있습니다.</p>
  </>
}

export function RenewBody() {
  return <ul className="list-disc space-y-2 break-keep pl-5">
    <li>그래픽카드에서 어떤 오류가 발생했는지 모르면 고치기 어려워요</li>
    <li>앞으로 그래픽카드 오류가 나면 다음의 정보를 함께 보내요
      <ul className="mt-1 list-[circle] space-y-1 pl-5">
        <li>그래픽카드 모델명</li>
        <li>메모리 크기</li>
        <li>드라이버 버전</li>
        <li>오류 번호</li>
      </ul>
    </li>
    <li>동의하지 않으면 오류 정보 보내기가 꺼져요</li>
    <li>환경설정에서 다시 켤 수 있어요. 이 경우에는 추가 동의를 받지 않아요</li>
  </ul>
}
