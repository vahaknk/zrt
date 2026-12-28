FROM postgres:18-alpine
RUN apk add --no-cache age rclone openssh-client python3
WORKDIR /app
COPY job.py ./
CMD ["python3", "-u", "job.py"]
