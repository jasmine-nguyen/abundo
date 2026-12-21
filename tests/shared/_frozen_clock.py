"""A datetime class whose now() is one fixed instant, for monkeypatching a module's `datetime`."""
from datetime import datetime


def frozen_datetime(instant: datetime) -> type[datetime]:
    class _FrozenDatetime(datetime):
        @classmethod
        def now(cls, tz=None):
            return instant.astimezone(tz)

    return _FrozenDatetime
