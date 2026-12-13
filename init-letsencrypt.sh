#!/bin/bash

# Configuration
DOMAIN="kth.sltdigitallab.lk"
EMAIL="admin@kth.sltdigitallab.lk"
DATA_PATH="./certbot"

echo "======================================"
echo "Starting Let's Encrypt SSL Setup..."
echo "======================================"

# Clean up any broken previous attempts
echo "### Cleaning up old certificates..."
sudo rm -rf "$DATA_PATH"

# 1. Create dummy certificates so Nginx can start
echo "### Creating dummy certificates..."
mkdir -p "$DATA_PATH/conf/live/$DOMAIN"
docker compose run --rm --entrypoint "/bin/sh -c" certbot \
  "openssl req -x509 -nodes -newkey rsa:4096 -days 1 \
  -keyout '/etc/letsencrypt/live/$DOMAIN/privkey.pem' \
  -out '/etc/letsencrypt/live/$DOMAIN/fullchain.pem' \
  -subj '/CN=localhost'"

# 2. Start Nginx
echo "### Starting Nginx..."
docker compose up -d --build frontend

# 3. Delete dummy certificates
echo "### Deleting dummy certificates..."
docker compose run --rm --entrypoint "/bin/sh -c" certbot \
  "rm -Rf /etc/letsencrypt/live/$DOMAIN && \
  rm -Rf /etc/letsencrypt/archive/$DOMAIN && \
  rm -Rf /etc/letsencrypt/renewal/$DOMAIN.conf"

# 4. Request real Let's Encrypt certificates
echo "### Requesting Let's Encrypt certificates..."
docker compose run --rm --entrypoint "/bin/sh -c" certbot \
  "certbot certonly --webroot -w /var/www/certbot \
  --email $EMAIL \
  -d $DOMAIN \
  --rsa-key-size 4096 \
  --agree-tos \
  --force-renewal \
  --non-interactive"

# 5. Reload Nginx to use the new certificates
echo "### Reloading Nginx..."
docker compose exec frontend nginx -s reload

echo "======================================"
echo "SSL Setup Completed Successfully!"
echo "======================================"
