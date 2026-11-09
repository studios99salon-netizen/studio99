FROM python:3.12-slim
ENV PYTHONDONTWRITEBYTECODE=1 MPLCONFIGDIR=/tmp/matplotlib
RUN apt-get update && apt-get install -y --no-install-recommends libgl1 libglib2.0-0 libportaudio2 && rm -rf /var/lib/apt/lists/*
WORKDIR /service
COPY requirements.txt download_models.py ./
RUN pip install --no-cache-dir -r requirements.txt && python download_models.py /models
COPY app.py engine.py ./
USER 65534:65534
EXPOSE 8080
CMD ["uvicorn", "app:app", "--host", "0.0.0.0", "--port", "8080", "--no-access-log"]
