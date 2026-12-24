
ARG NODE_IMAGE=node:22-alpine@sha256:83d923b3c7447fd998cbada9d918d67f64efc7375a104f4ce681f0e8cd496400
ARG NGINX_IMAGE=nginx:1.30-alpine@sha256:83cc137be6094da4a311e2882a048eb15d463ff06250f4c05dd611d27468bdce

FROM ${NODE_IMAGE} AS build
WORKDIR /src
RUN corepack enable && corepack prepare pnpm@12.10.0 --activate
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml turbo.json tsconfig.base.json ./
COPY packages/schema/package.json packages/schema/
COPY packages/engine/package.json packages/engine/
COPY packages/examples/package.json packages/examples/
COPY apps/renderer/package.json apps/renderer/
COPY apps/api/package.json apps/api/
COPY apps/builder/package.json apps/builder/
COPY e2e/package.json e2e/
RUN pnpm install --frozen-lockfile
COPY . .
RUN node -e "require('child_process').execFileSync('tar',['-czf','/tmp/fobu-source.tar.gz',...require('fs').readFileSync('SOURCE.txt','utf8').trim().split('\n')])"
ARG APP_VERSION=0.1.1
ENV VITE_APP_VERSION=${APP_VERSION}
RUN pnpm --filter @fobu/renderer build && pnpm --filter @fobu/builder build && pnpm --filter @fobu/api build

# Collect only the runtime files, without OS tools or package managers.
FROM ${NODE_IMAGE} AS nodefiles
RUN mkdir -p /rootfs/lib /rootfs/usr/lib /rootfs/usr/local/bin /rootfs/data/uploads /rootfs/tmp && \
    chmod 1777 /rootfs/tmp && chown -R 1000:1000 /rootfs/data && \
    cp -L /lib/ld-musl-*.so.1 /rootfs/lib/ && \
    cp -L /usr/lib/libstdc++.so.6 /usr/lib/libgcc_s.so.1 /rootfs/usr/lib/ && \
    cp /usr/local/bin/node /rootfs/usr/local/bin/

FROM ${NGINX_IMAGE} AS webfiles
COPY docker/nginx.conf.template /tmp/site
RUN mkdir -p /rootfs/lib /rootfs/usr/lib /rootfs/usr/sbin /rootfs/etc/nginx /rootfs/tmp && \
    chmod 1777 /rootfs/tmp && cp -L /lib/ld-musl-*.so.1 /rootfs/lib/ && \
    cp -L /usr/lib/libpcre2-8.so.0 /usr/lib/libssl.so.3 /usr/lib/libcrypto.so.3 /usr/lib/libz.so.1 /rootfs/usr/lib/ && \
    cp /usr/sbin/nginx /rootfs/usr/sbin/ && cp /etc/nginx/mime.types /rootfs/etc/nginx/ && \
    API_UPSTREAM=api:3000 NGINX_RESOLVER=127.0.0.11 envsubst '$API_UPSTREAM $NGINX_RESOLVER' </tmp/site >/rootfs/etc/nginx/site.conf
COPY docker/nginx.conf /rootfs/etc/nginx/nginx.conf

FROM scratch AS web
ARG APP_VERSION=0.1.1
LABEL org.opencontainers.image.title="fobu-web" org.opencontainers.image.version="${APP_VERSION}"
COPY --from=webfiles /rootfs/ /
COPY --from=build /src/apps/renderer/dist /usr/share/nginx/html
COPY --from=build /src/apps/builder/dist /usr/share/nginx/html/app
COPY --from=build /tmp/fobu-source.tar.gz /usr/share/nginx/html/
COPY LICENSE THIRD_PARTY_NOTICES.txt RUNTIME_NOTICES.txt /usr/share/nginx/html/
USER 101:101
EXPOSE 80
HEALTHCHECK --interval=30s --timeout=3s CMD ["/usr/sbin/nginx","-t","-e","stderr"]
CMD ["/usr/sbin/nginx","-e","stderr","-g","daemon off;"]

FROM scratch AS api
ARG APP_VERSION=0.1.1
LABEL org.opencontainers.image.title="fobu-api" org.opencontainers.image.version="${APP_VERSION}"
COPY --from=nodefiles /rootfs/ /
WORKDIR /app
ENV NODE_ENV=production PORT=3000 UPLOAD_DIR=/data/uploads MIGRATIONS_DIR=/app/drizzle APP_VERSION=${APP_VERSION} HOME=/tmp
COPY --from=build /src/apps/api/dist ./dist
COPY --from=build /src/apps/api/drizzle ./drizzle
COPY LICENSE THIRD_PARTY_NOTICES.txt RUNTIME_NOTICES.txt ./
USER 1000:1000
VOLUME ["/data"]
EXPOSE 3000
HEALTHCHECK --interval=10s --timeout=3s --start-period=20s CMD ["/usr/local/bin/node","-e","fetch('http://127.0.0.1:3000/api/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]
CMD ["/usr/local/bin/node","--enable-source-maps","dist/main.js"]
