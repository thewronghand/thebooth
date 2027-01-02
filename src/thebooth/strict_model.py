"""모르는 필드와 느슨한 형 변환을 받지 않는 자료 모델."""

from pydantic import BaseModel, ConfigDict


class StrictModel(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False, strict=True)
