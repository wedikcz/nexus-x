FROM python:3.12-slim

WORKDIR /app

RUN apt-get update && \
    apt-get install -y --no-install-recommends ffmpeg curl fonts-dejavu-core && \
    rm -rf /var/lib/apt/lists/*

COPY deploy/huggingface/requirements.txt ./requirements.txt
RUN pip install --no-cache-dir -r requirements.txt

COPY proto /proto
COPY services/render /app
COPY deploy/huggingface/app.py /app/hf_app.py

RUN mkdir -p /tmp/nexus-renders && chmod -R 777 /tmp/nexus-renders

ENV PORT=7860
ENV GRADIO_SERVER_NAME=0.0.0.0
ENV GRADIO_SERVER_PORT=7860
ENV RENDER_STORAGE_DIR=/tmp/nexus-renders
ENV NEXUS_PROVIDER_MODE=open-weight

EXPOSE 7860

CMD ["python", "hf_app.py"]
