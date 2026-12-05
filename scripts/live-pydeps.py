# Print `name==version` for every distribution installed in the running
# interpreter. Fed to the LIVE api image's python over stdin by
# release-images.yml (auto-patch mode) to pin a rebuild to what prod runs:
#
#   docker run --rm -i --entrypoint python <live-api-image> - < scripts/live-pydeps.py
#
# The prod image ships no pip (api/Dockerfile), so `pip freeze` is not an
# option; importlib.metadata reads the same dist-info pip would.
import importlib.metadata as md

for line in sorted({f"{d.metadata['Name']}=={d.version}" for d in md.distributions() if d.metadata["Name"]}):
    print(line)
