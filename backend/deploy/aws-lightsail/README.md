# Lightsail deployment files

Use `Dockerfile.lightsail` with this Compose file to run the backend behind Caddy HTTPS. Full instructions and required environment variables are in [`docs/AWS_LIGHTSAIL_DEPLOYMENT.md`](../../docs/AWS_LIGHTSAIL_DEPLOYMENT.md).

Run from the backend root:

```bash
docker compose --env-file .env -f deploy/aws-lightsail/docker-compose.yml up -d --build
```
