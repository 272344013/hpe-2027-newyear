FROM python:3.11-slim
WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt \
    -i https://pypi.tuna.tsinghua.edu.cn/simple \
    --timeout 60
COPY app ./app
EXPOSE 8000
# 单进程 40 线程在 1000 并发时排队严重，默认起 4 个 worker（可用 UVICORN_WORKERS 覆盖）
CMD ["sh", "-c", "exec uvicorn app.main:app --host 0.0.0.0 --port 8000 --workers ${UVICORN_WORKERS:-4}"]
