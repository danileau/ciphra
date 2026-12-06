### Added
- **The start page now explains how ciphra is ready for quantum computers.**
  A short section under "Zero-knowledge architecture" says in plain words why
  your entries stay protected, and the technical details add the cryptography
  behind it and a way to check the connection yourself.

### Security
- **Post-quantum key exchange on every hop.** Your connection to ciphra
  already used hybrid post-quantum encryption (ML-KEM-768 with X25519) from
  your browser to our edge; the hop from the edge to our server now asks for
  it first too, instead of relying on a default. Your health data itself
  never depended on this: it is protected by symmetric encryption only, which
  quantum computers are not known to break.
