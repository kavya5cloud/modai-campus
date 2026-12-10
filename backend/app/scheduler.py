"""Scheduler service: periodic housekeeping (retention). One instance per deployment.

    python -m app.scheduler
"""

import logging
import signal
import time

from app.core.config import get_settings
from app.core.logging import configure_logging
from app.services import retention

INTERVAL = 3600
HEARTBEAT = "/tmp/modai-scheduler.alive"  # touched every loop; the container healthcheck reads its age
_stop = False


def _handle(*_):
    global _stop
    _stop = True


def main() -> None:
    configure_logging(get_settings().log_level)
    log = logging.getLogger("modai.scheduler")
    signal.signal(signal.SIGTERM, _handle)
    signal.signal(signal.SIGINT, _handle)
    log.info("scheduler started; retention runs every %ss", INTERVAL)
    next_run = time.monotonic() + 60  # let the stack settle first
    while not _stop:
        if time.monotonic() >= next_run:
            try:
                retention.run_once()
            except Exception:
                log.exception("retention run failed")
            next_run = time.monotonic() + INTERVAL
        with open(HEARTBEAT, "w") as f:
            f.write(str(time.time()))
        time.sleep(5)


if __name__ == "__main__":
    main()
