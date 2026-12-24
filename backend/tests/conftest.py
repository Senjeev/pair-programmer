import os
import tempfile

# Settings are read at import time, so this must run before the app is imported.
# Set TEST_DATABASE_URL to run against PostgreSQL. Use a throwaway database.
os.environ["DATABASE_URL"] = os.environ.get("TEST_DATABASE_URL") or (
    "sqlite:///" + os.path.join(tempfile.mkdtemp(), "test.db").replace("\\", "/")
)
