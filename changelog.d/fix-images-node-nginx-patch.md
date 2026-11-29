### Security
- Updated the runtime behind ciphra's pages to Node.js 24.22.3 and the web
  server in front of it to nginx 1.30.8, and rebuilt all three server images
  on current system packages (including fixed compression and XML libraries).
  The flaws fixed upstream are in features ciphra does not switch on, so
  none was exploitable here - patched regardless.
