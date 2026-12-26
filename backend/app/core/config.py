# app/core/config.py
import re

from pydantic import Field
from pydantic_settings import BaseSettings

# This project's other addresses at Vercel: previews and the one behind the login.
PREVIEW_ORIGIN = r"https://pair-programmer(-[a-z0-9-]+)?-jerrys-projects-9b928b50\.vercel\.app"


class Settings(BaseSettings):
    DATABASE_URL: str
    # New rooms per hour from one internet address. A school shares one address.
    ROOMS_PER_HOUR: int = Field(60, ge=1)
    # Websites that may use the server, separated by commas.
    ALLOWED_ORIGINS: str = "https://pair-programmer-lake.vercel.app,http://localhost:3000,http://127.0.0.1:3000"

    @property
    def allowed_origins(self) -> list[str]:
        return [o.strip().rstrip("/") for o in self.ALLOWED_ORIGINS.split(",") if o.strip()]

    def allows_origin(self, origin: str) -> bool:
        return origin in self.allowed_origins or re.fullmatch(PREVIEW_ORIGIN, origin) is not None

    class Config:
        env_file = ".env"

settings = Settings()