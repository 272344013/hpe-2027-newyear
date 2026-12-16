"""CSV 导出工具：带 UTF-8 BOM，Excel/WPS 直接打开不乱码（照 health2026）。"""
import csv
import io
from urllib.parse import quote

from fastapi.responses import StreamingResponse


def csv_response(filename: str, headers: list[str], rows: list[list]) -> StreamingResponse:
    buf = io.StringIO()
    writer = csv.writer(buf)
    writer.writerow(headers)
    writer.writerows(rows)
    data = "\ufeff" + buf.getvalue()
    dispo = f"attachment; filename*=UTF-8''{quote(filename)}"
    return StreamingResponse(
        io.BytesIO(data.encode("utf-8")),
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": dispo},
    )
