// Unit tests must never reach real infrastructure. dotenv does not override variables that
// already exist, so blanking these here keeps a developer's backend/.env out of the tests.
process.env.DATABASE_URL = '';
process.env.DATABASE_URL_OWNER = '';
// Never pick up a developer's Firebase credentials either: the backup is tested with a fake store.
process.env.FIREBASE_SERVICE_ACCOUNT_JSON = '';
process.env.FIREBASE_SERVICE_ACCOUNT_KEY_JSON = '';
process.env.FIREBASE_SERVICE_ACCOUNT_KEY_PATH = '';
