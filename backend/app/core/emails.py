"""Email addresses as campus directories use them.

Pydantic's EmailStr rejects special-use domains such as `.local`, which many university Active Directory
and LDAP forests use for internal accounts (e.g. `asha@campus.local`). This type accepts those, while still
rejecting malformed addresses. Deliverability is never checked: modAI sends no email and runs offline.
"""

from typing import Annotated

import email_validator
from pydantic import AfterValidator

# Documented way to allow a special-use name: remove it from this module-level list.
for _name in ("local",):
    if _name in email_validator.SPECIAL_USE_DOMAIN_NAMES:
        email_validator.SPECIAL_USE_DOMAIN_NAMES.remove(_name)


def _validate(value: str) -> str:
    try:
        return email_validator.validate_email(value, check_deliverability=False, globally_deliverable=False).normalized
    except email_validator.EmailNotValidError as exc:
        raise ValueError(f"value is not a valid email address: {exc}") from exc


CampusEmail = Annotated[str, AfterValidator(_validate)]
