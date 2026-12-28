"""SQLite engine, session handling and automatic table creation."""
from __future__ import annotations

from collections.abc import Iterator
from contextlib import contextmanager

from sqlalchemy import Engine, String, cast, create_engine, event, inspect, text
from sqlalchemy.orm import DeclarativeBase, Session, sessionmaker

from . import config

config.ensure_directories()

engine = create_engine(
    f"sqlite:///{config.DB_PATH.as_posix()}",
    connect_args={"check_same_thread": False, "timeout": 15},
    # Opening a file costs nothing. With a limit, two phones that open the app together could stop it for 30 seconds.
    max_overflow=-1,
)


@event.listens_for(engine, "connect")
def _configure_sqlite(connection, _record) -> None:  # type: ignore[no-untyped-def]
    cursor = connection.cursor()
    cursor.execute("PRAGMA journal_mode=WAL")
    cursor.execute("PRAGMA synchronous=NORMAL")
    cursor.close()


SessionLocal = sessionmaker(bind=engine, expire_on_commit=False)


class Base(DeclarativeBase):
    pass


def init_db() -> None:
    from . import models  # also registers the tables

    bring_up_to_date(engine)
    with session_scope() as session:
        if session.query(models.Person).count() == 0:
            session.add(models.Person(id=1, name="Me"))


def bring_up_to_date(target: Engine) -> None:
    """Give a database the tables, columns and rows this version needs. What is in it stays."""
    from .models import ClothingItem, Person

    Base.metadata.create_all(target)
    added = _add_missing_columns(target)
    with Session(target) as session:
        if ("Person", "setUp") in added:
            # People from an earlier version who have clothes know their way around. The others get the welcome.
            owners = session.query(ClothingItem.person_id)
            session.query(Person).filter(Person.id.not_in(owners)).update({"set_up": False})
        if ("Person", "guided") in added:
            session.query(Person).filter(Person.set_up.is_(False)).update({"guided": False})
        if ("Trip", "pajamaIds") in added:
            _sort_out_pajamas(session)
        _start_diary(session)
        _one_gray(session)
        session.commit()


def _sort_out_pajamas(session: Session) -> None:
    """Before pajamas had a category, they were tops and bottoms. This happens once, so whoever moves one back keeps it there."""
    from .models import ClothingItem
    from .pajamas import NAMED, PAJAMAS

    for item in session.query(ClothingItem).filter(ClothingItem.category.in_(("top", "bottom"))):
        if NAMED.search(item.sub_category or ""):
            item.category = PAJAMAS


def _one_gray(session: Session) -> None:
    """Clothes from earlier versions can be "grey" or "gray". Writing the color again settles it."""
    from .models import ClothingItem

    grey = ClothingItem.primary_color.ilike("%grey%") | cast(ClothingItem.secondary_colors, String).ilike("%grey%")
    for item in session.query(ClothingItem).filter(grey):
        item.primary_color, item.secondary_colors = item.primary_color, item.secondary_colors


def _start_diary(session: Session) -> None:
    """Earlier versions only kept the last date an item was worn. Make that the first entry of its diary."""
    from .models import ClothingItem, Wear

    known = session.query(Wear.item_id)
    worn = session.query(ClothingItem).filter(ClothingItem.last_worn_at.is_not(None), ClothingItem.id.not_in(known))
    for item in worn.all():
        day = item.last_worn_at.astimezone().date().isoformat()  # type: ignore[union-attr]
        session.add(Wear(person_id=item.person_id, item_id=item.id, day=day))


def _add_missing_columns(target: Engine) -> set[tuple[str, str]]:
    """Columns that came later start with their default. Returns what was added."""
    added: set[tuple[str, str]] = set()
    existing = inspect(target)
    with target.begin() as connection:
        for table in Base.metadata.sorted_tables:
            present = {column["name"] for column in existing.get_columns(table.name)}
            for column in table.columns:
                if column.name in present or column.server_default is None:
                    continue
                kind = column.type.compile(target.dialect)
                default = column.server_default.arg
                connection.execute(
                    text(f'ALTER TABLE "{table.name}" ADD COLUMN "{column.name}" {kind} NOT NULL DEFAULT \'{default}\'')
                )
                added.add((table.name, column.name))
    return added


@contextmanager
def session_scope() -> Iterator[Session]:
    session = SessionLocal()
    try:
        yield session
        session.commit()
    except Exception:
        session.rollback()
        raise
    finally:
        session.close()


def get_session() -> Iterator[Session]:
    """FastAPI dependency. Routes commit explicitly."""
    session = SessionLocal()
    try:
        yield session
    finally:
        session.close()
