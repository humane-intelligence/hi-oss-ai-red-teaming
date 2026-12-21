"""Request/response schemas for the organizations API.

The service-owned update contract (`OrganizationUpdateChanges`) stays in
`services/organizations.py` — these are the HTTP-facing shapes only.
"""

from datetime import datetime
from uuid import UUID

from pydantic import BaseModel
from pydantic import ConfigDict
from pydantic import Field
from pydantic import field_validator

from app.core.organizations.models import Organization

# Lowercase words joined by single hyphens: it lands verbatim in the sign-in link (`/o/<slug>`).
SLUG_PATTERN = r"^[a-z0-9]+(-[a-z0-9]+)*$"
_SLUG_DESCRIPTION = (
    "Sign-in link name (`/o/<slug>`): lowercase letters, digits and single hyphens, 3-63 characters, "
    "unique among live organizations."
)
_LOGO_LIGHT_DESCRIPTION = (
    "Image key (from `POST /api/v1/images`, public, uploaded by the caller) of the organization's light-theme logo."
)
_LOGO_DARK_DESCRIPTION = "Image key of the organization's dark-theme logo, same rules as `logo_light_key`."


class OrganizationCreate(BaseModel):
    """Payload accepted by `POST /v1/organizations`."""

    model_config = ConfigDict(
        json_schema_extra={"example": {"name": "Acme Corp", "description": "Acme's red-teaming tenant."}}
    )

    name: str = Field(
        max_length=255, description="Organization name. Must be unique among live rows.", examples=["Acme Corp"]
    )
    description: str | None = Field(
        default=None,
        max_length=1024,
        description="Optional free-text description.",
        examples=["Acme's red-teaming tenant."],
    )
    slug: str | None = Field(
        default=None,
        min_length=3,
        max_length=63,
        pattern=SLUG_PATTERN,
        description=_SLUG_DESCRIPTION,
        examples=["acme"],
    )
    logo_light_key: str | None = Field(default=None, max_length=1024, description=_LOGO_LIGHT_DESCRIPTION)
    logo_dark_key: str | None = Field(default=None, max_length=1024, description=_LOGO_DARK_DESCRIPTION)


class OrganizationUpdate(BaseModel):
    """Payload accepted by `PATCH /v1/organizations/{organization_id}`. All fields optional."""

    model_config = ConfigDict(json_schema_extra={"example": {"name": "Acme Corporation"}})

    name: str | None = Field(
        default=None,
        max_length=255,
        description="New name; must not be null. Omit to leave unchanged.",
        examples=["Acme Corporation"],
    )
    description: str | None = Field(
        default=None, max_length=1024, description="New description. Explicit null clears it.", examples=["Updated."]
    )
    slug: str | None = Field(
        default=None,
        min_length=3,
        max_length=63,
        pattern=SLUG_PATTERN,
        description=f"{_SLUG_DESCRIPTION} Explicit null clears it.",
        examples=["acme"],
    )
    logo_light_key: str | None = Field(
        default=None, max_length=1024, description=f"{_LOGO_LIGHT_DESCRIPTION} Explicit null removes it."
    )
    logo_dark_key: str | None = Field(
        default=None, max_length=1024, description=f"{_LOGO_DARK_DESCRIPTION} Explicit null removes it."
    )

    @field_validator("name")
    @classmethod
    def _name_not_null(cls, value: str | None) -> str:
        # Omitted skips the validator; only an explicit null reaches here.
        if value is None:
            raise ValueError("must not be null; omit the field to leave it unchanged")
        return value


class OrganizationBase(BaseModel):
    """Slim identity projection of an `Organization` — embedded where a response references one (e.g. a user's org)."""

    model_config = ConfigDict(
        json_schema_extra={"example": {"id": "7c9e6679-7425-40de-944b-e07fc1f90ae7", "name": "Acme Corp"}}
    )

    id: UUID = Field(description="Server-assigned organization identifier.")
    name: str = Field(description="Organization name.", examples=["Acme Corp"])

    @classmethod
    def from_organization(cls, organization: Organization) -> OrganizationBase:
        """Project an `Organization` ORM row into the slim embedded shape."""
        return cls(id=organization.id, name=organization.name)

    @classmethod
    def from_optional_live(cls, organization: Organization | None) -> OrganizationBase | None:
        """Project a *related* org for embedding, treating a soft-deleted (or absent) org as no relation.

        The None/soft-deleted guard is the generic `BaseModel.live`; this is the
        authoritative soft-delete rule for the embed (a many-to-one `with_live`
        does not reliably filter across identity-map states).
        """
        org = Organization.live(organization)
        return cls.from_organization(org) if org is not None else None


class OrganizationWithLogo(OrganizationBase):
    """`OrganizationBase` plus its logo — what a signed-in client needs to brand its own organization."""

    logo_light_key: str | None = Field(
        default=None, description="Image key of the light-theme logo (`GET /api/v1/images/{key}`); null when unset."
    )
    logo_dark_key: str | None = Field(default=None, description="Image key of the dark-theme logo; null when unset.")

    @classmethod
    def from_organization(cls, organization: Organization) -> OrganizationWithLogo:
        """Project an `Organization` ORM row with its logo keys."""
        return cls(
            id=organization.id,
            name=organization.name,
            logo_light_key=organization.logo_light_key,
            logo_dark_key=organization.logo_dark_key,
        )

    @classmethod
    def from_optional_live(cls, organization: Organization | None) -> OrganizationWithLogo | None:
        """Same soft-delete rule as `OrganizationBase.from_optional_live`."""
        org = Organization.live(organization)
        return cls.from_organization(org) if org is not None else None


class OrganizationBrandingResponse(BaseModel):
    """What the sign-in page at `/o/<slug>` shows, readable without a session."""

    model_config = ConfigDict(
        json_schema_extra={
            "example": {
                "name": "Acme Corp",
                "logo_light_key": "2026/12/21/3f2a00000000400080000000000000a1.png",
                "logo_dark_key": None,
            }
        }
    )

    name: str = Field(description="Organization name.", examples=["Acme Corp"])
    logo_light_key: str | None = Field(
        description="Image key of the light-theme logo (`GET /api/v1/images/{key}`); null when unset. "
        "A client shows the other theme's logo when only one is set."
    )
    logo_dark_key: str | None = Field(description="Image key of the dark-theme logo; null when unset.")


class OrganizationResponse(OrganizationBase):
    """Public view of an `Organization` row."""

    model_config = ConfigDict(
        json_schema_extra={
            "example": {
                "id": "7c9e6679-7425-40de-944b-e07fc1f90ae7",
                "name": "Acme Corp",
                "description": "Acme's red-teaming tenant.",
                "slug": "acme",
                "logo_light_key": "2026/12/21/3f2a00000000400080000000000000a1.png",
                "logo_dark_key": None,
                "created_at": "2026-01-01T12:00:00Z",
                "updated_at": "2026-01-02T09:30:00Z",
            }
        }
    )

    description: str | None = Field(default=None, description="Free-text description, if any.")
    slug: str | None = Field(default=None, description="Sign-in link name (`/o/<slug>`); null when unset.")
    logo_light_key: str | None = Field(
        default=None, description="Image key of the light-theme logo (`GET /api/v1/images/{key}`); null when unset."
    )
    logo_dark_key: str | None = Field(default=None, description="Image key of the dark-theme logo; null when unset.")
    created_at: datetime = Field(description="UTC timestamp of creation.", examples=["2026-01-01T12:00:00Z"])
    updated_at: datetime = Field(description="UTC timestamp of the last update.", examples=["2026-01-02T09:30:00Z"])
    deleted_at: datetime | None = Field(
        default=None,
        description="UTC timestamp of the soft-delete; null unless this row is a tombstone (`deleted=true` listings).",
    )
    deleted_by_id: UUID | None = Field(
        default=None,
        description="User who deleted the organization; null on a live row, or when the delete predates this field.",
    )

    @classmethod
    def from_organization(cls, organization: Organization) -> OrganizationResponse:
        """Project an `Organization` ORM row into the public response shape."""
        return cls(
            id=organization.id,
            name=organization.name,
            description=organization.description,
            slug=organization.slug,
            logo_light_key=organization.logo_light_key,
            logo_dark_key=organization.logo_dark_key,
            created_at=organization.created_at,
            updated_at=organization.updated_at,
            deleted_at=organization.deleted_at,
            deleted_by_id=organization.deleted_by_id,
        )


class OrganizationMemberAdd(BaseModel):
    """Payload accepted by `POST /v1/organizations/{organization_id}/members`."""

    model_config = ConfigDict(json_schema_extra={"example": {"user_id": "f3a1d2b4-1c2e-4f56-8a7b-9c0d1e2f3a4b"}})

    user_id: UUID = Field(description="Identifier of the user to assign to this organization.")
