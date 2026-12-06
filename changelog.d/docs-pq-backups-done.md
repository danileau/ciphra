### Security
- **Server backups are now post-quantum encrypted.** The nightly backup of
  the server database is encrypted to a hybrid post-quantum key (ML-KEM-768
  with X25519). Older backups, which used a classical key, are deleted
  within 90 days. The start page and the security model now say
  so instead of announcing it as planned.
