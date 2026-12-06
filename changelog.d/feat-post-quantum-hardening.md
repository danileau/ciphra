### Security
- **Post-quantum key exchange on every hop.** Your connection to ciphra
  already used hybrid post-quantum encryption (ML-KEM-768 with X25519) from
  your browser to our edge; the hop from the edge to our server now requires
  it first too, instead of relying on a default. Your health data itself
  never depended on this: it is protected by symmetric encryption only, which
  quantum computers do not break.
