from app import db


NEON_DSN = (
    "postgresql://neondb_owner:secret@ep-tiny-waterfall-123456-pooler.ap-southeast-1.aws.neon.tech"
    "/neondb?sslmode=require&channel_binding=require"
)


def test_dsn_strips_channel_binding_for_asyncpg(monkeypatch):
    monkeypatch.setattr(db.settings, "database_url", NEON_DSN)
    dsn = db._dsn_for_asyncpg()
    assert "channel_binding" not in dsn
    assert "sslmode=require" in dsn
    assert dsn.startswith("postgresql://neondb_owner:secret@")


def test_local_database_uses_no_tls(monkeypatch):
    monkeypatch.setattr(db.settings, "database_ssl", "")
    monkeypatch.setattr(
        db.settings,
        "database_url",
        "postgresql://enterprisex:enterprisex@127.0.0.1:5450/enterprisex",
    )
    assert db._ssl_setting() is False


def test_remote_database_requires_tls(monkeypatch):
    monkeypatch.setattr(db.settings, "database_ssl", "")
    monkeypatch.setattr(db.settings, "database_url", NEON_DSN)
    assert db._ssl_setting() == "require"


def test_ssl_mode_can_be_overridden(monkeypatch):
    monkeypatch.setattr(db.settings, "database_ssl", "verify-full")
    assert db._ssl_setting() == "verify-full"
