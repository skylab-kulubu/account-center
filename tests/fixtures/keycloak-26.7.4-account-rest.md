# Keycloak Account REST 26.7.4 fixture contract

These JSON documents pin the response shapes consumed by Account Center to
Keycloak `26.7.4`. The field inventory is derived from the tagged upstream
implementations and representations:

- `AccountRestService` and `AbstractUserRepresentation` for the profile.
- `AccountCredentialResource.CredentialContainer` and
  `CredentialMetadataRepresentation` for credentials.
- `SessionResource`, `SessionRepresentation`, and `DeviceRepresentation` for
  the sessions of each device; `devices-offline` adds a SkyApp session that is
  only offline, and an online and an offline session with the same ID.
- `DefaultUserProfile.toRepresentation` and `UserProfileUtil.createUserProfileMetadata`
  (`UserProfileMetadata`, `UserProfileAttributeMetadata`,
  `UserProfileAttributeGroupMetadata`) for the `userProfileMetadata=true` profile.
- `AccountRestService.groupMemberships` with `ModelToRepresentation.toRepresentation(group, full)`
  (`GroupRepresentation`) for `/account/groups?briefRepresentation=false`.

The fixture deliberately contains attributes outside the pinned set
(`skyMail`, `usernameChangedAt`, `locale`), IP addresses, credential IDs,
credential data, and group role mappings. Contract tests must prove that none
of those fields survive normalization into Account Center view models, while
the pinned `schoolEmail`/`personalEmail`/`skyNumber`/`department`/`university`
attributes and the evaluated profile metadata do.

These fixtures are derived from the tagged upstream source, not recorded from
a live realm. The adapter refuses any member outside the pinned key sets, so a
Keycloak upgrade changes the version in the file names together with these
documents (see `docs/keycloak-26.7.4-contract.md`).
