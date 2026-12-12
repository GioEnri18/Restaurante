# Fase 4.7: Dockerfile multi-stage para frontend React + Vite servido con Nginx
FROM node:22-alpine AS builder
WORKDIR /app
COPY package.json package-lock.json* ./
RUN npm ci

ARG VITE_API_BASE_URL=/api/v1
ARG VITE_APP_NAME="POS Restaurante Guatemala"
ARG VITE_ENABLE_DELIVERY=false
ARG VITE_ENABLE_PUBLIC_ORDERS=false
ARG VITE_TURNSTILE_SITE_KEY=
ENV VITE_API_BASE_URL=${VITE_API_BASE_URL}
ENV VITE_APP_NAME=${VITE_APP_NAME}
ENV VITE_ENABLE_DELIVERY=${VITE_ENABLE_DELIVERY}
ENV VITE_ENABLE_PUBLIC_ORDERS=${VITE_ENABLE_PUBLIC_ORDERS}
ENV VITE_TURNSTILE_SITE_KEY=${VITE_TURNSTILE_SITE_KEY}

COPY . .
RUN npm run build

FROM nginx:1.27-alpine AS runner
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY nginx-seguridad-headers.inc /etc/nginx/conf.d/seguridad-headers.inc
COPY --from=builder /app/dist /usr/share/nginx/html
EXPOSE 80
CMD ["nginx", "-g", "daemon off;"]
