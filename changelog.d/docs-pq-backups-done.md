### Security
- **Server backups are now post-quantum encrypted.** The nightly backup of
  the server database is encrypted to a hybrid post-quantum key (ML-KEM-768
  with X25519) since 2026-12-06. Older backups, which used a classical key,
  are deleted by 2027-03-06. The start page and the security model now say
  so instead of announcing it as planned.
