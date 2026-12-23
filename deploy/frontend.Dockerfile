FROM node:22-alpine AS build
WORKDIR /app
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY frontend/ ./
ARG STAFF_HOST=admin.localhost
ARG MAP_DEMO=false
ENV VITE_MAP_DEMO=$MAP_DEMO
ENV VITE_STAFF_HOST=$STAFF_HOST VITE_LOCAL_DEMO=false VITE_TILE_PROXY=true
RUN npm run build && test -z "$(find dist -name 'dtp-*.bin')"
FROM nginx:stable-alpine
COPY deploy/nginx.conf /etc/nginx/templates/default.conf.template
COPY --from=build /app/dist /usr/share/nginx/html
COPY --from=build /app/node_modules/@fontsource-variable/golos-text/LICENSE /usr/share/nginx/html/licenses/golos-text.txt
COPY --from=build /app/node_modules/@fontsource-variable/inter/LICENSE /usr/share/nginx/html/licenses/inter.txt
ADD deploy/basemap.tar.gz /usr/share/nginx/html/overview/
EXPOSE 80
