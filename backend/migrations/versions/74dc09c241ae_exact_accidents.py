"""Публичные координаты ДТП без привязки к сетке."""

from alembic import op

revision = "74dc09c241ae"
down_revision = "3dacc2bb4573"
branch_labels = None
depends_on = None

SCOPE = """
    WHERE o.layer_id = l.id AND l.fields ? 'Вид ДТП'
      AND ST_GeometryType(o.geom) = 'ST_Point'
"""


def upgrade():
    """Обновляет только производную геометрию. Доступ определяют флаги слоя и записи."""
    op.execute("UPDATE objects AS o SET public_geom = o.geom FROM layers AS l " + SCOPE)


def downgrade():
    """Восстанавливает прежнее округление Python, включая пограничные значения."""
    import sqlalchemy as sa

    conn = op.get_bind()
    rows = conn.execute(
        sa.text("SELECT o.id, ST_X(o.geom), ST_Y(o.geom) FROM objects AS o, layers AS l " + SCOPE)
    )
    params = [{"key": k, "x": round(x, 2), "y": round(y, 2)} for k, x, y in rows]
    if params:
        conn.execute(
            sa.text(
                "UPDATE objects SET public_geom = ST_SetSRID(ST_MakePoint(:x, :y), 4326) WHERE id = :key"
            ),
            params,
        )
