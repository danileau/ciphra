### Security
- **Server backups are now post-quantum encrypted.** The nightly backup of
  the server database is encrypted to a hybrid post-quantum key (ML-KEM-768
  with X25519). Older backups were re-encrypted to it; the last classical
  copies on the secondary storage expire within 30 days. The start page and the security model now say
  so instead of announcing it as planned.
