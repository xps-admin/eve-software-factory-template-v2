FROM ghcr.io/librechat-ai/librechat@sha256:4a3967a47031c1fdba8302a6a341be7671101e40b617f7934ba25aac69fcea2b

WORKDIR /app
COPY --chown=node:node deploy/librechat /app/eve
ENV CONFIG_PATH=/app/eve/librechat.yaml
CMD ["node", "/app/eve/start.cjs"]
