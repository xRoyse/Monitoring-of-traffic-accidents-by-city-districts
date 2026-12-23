from alembic import context
from sqlalchemy import text

from app import models  # noqa: F401
from app.db import Base, engine


def include_object(obj, name, type_, reflected, compare_to):
    # PostgreSQL reflects geography casts in a different textual form. These
    # two expression indexes are explicitly managed by the initial migration.
    if type_ == 'index' and name in {'ix_objects_geom_geography', 'ix_objects_public_geom_geography'}:
        return False
    return name not in {
        "spatial_ref_sys",
        "geometry_columns",
        "geography_columns",
        "topology",
        "layer",
    }


with engine.connect() as connection:
    connection.execute(text("CREATE EXTENSION IF NOT EXISTS postgis"))
    connection.commit()
    context.configure(
        connection=connection,
        target_metadata=Base.metadata,
        include_object=include_object,
        compare_type=True,
    )
    with context.begin_transaction():
        context.run_migrations()
