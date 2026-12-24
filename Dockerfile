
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

# Maintenance tools shared by both non-root images. No package manager.
FROM ${NODE_IMAGE} AS tools
RUN mkdir -p /tools/bin && cp /bin/busybox /tools/bin/ && for app in sh tar gzip gunzip cat ls echo id pwd ps mkdir rm mv cp chmod touch grep sed awk wget mktemp sha256sum df du head tail date env sleep stat find wc; do busybox --list | grep -qx "$app" && ln -s busybox "/tools/bin/$app" || exit 1; done
COPY docker/busybox-source.tar.gz /tools/licenses/busybox-source.tar.gz
RUN echo "ef38f050c6cf69bf5c400fcd833c797f9f8ed0f144a9aac84a8ad05d8c4671ec  /tools/licenses/busybox-source.tar.gz" | sha256sum -c -

FROM ${NODE_IMAGE} AS nodefiles
RUN mkdir -p /rootfs/lib /rootfs/usr/lib /rootfs/usr/local/bin /rootfs/data/uploads /rootfs/tmp && \
    chmod 1777 /rootfs/tmp && chown -R 1000:1000 /rootfs/data && \
    cp -L /lib/ld-musl-*.so.1 /rootfs/lib/ && \
    cp -L /usr/lib/libstdc++.so.6 /usr/lib/libgcc_s.so.1 /rootfs/usr/lib/ && \
    cp /usr/local/bin/node /rootfs/usr/local/bin/

FROM ${NGINX_IMAGE} AS webfiles
COPY docker/nginx.conf.template /rootfs/etc/nginx/site.template
COPY docker/web-start.sh /rootfs/web-start.sh
RUN mkdir -p /rootfs/lib /rootfs/usr/lib /rootfs/usr/sbin /rootfs/etc/nginx /rootfs/tmp && \
    chmod 1777 /rootfs/tmp && cp -L /lib/ld-musl-*.so.1 /rootfs/lib/ && \
    cp -L /usr/lib/libpcre2-8.so.0 /usr/lib/libssl.so.3 /usr/lib/libcrypto.so.3 /usr/lib/libz.so.1 /rootfs/usr/lib/ && \
    cp /usr/sbin/nginx /rootfs/usr/sbin/ && cp /etc/nginx/mime.types /rootfs/etc/nginx/
COPY docker/nginx.conf /rootfs/etc/nginx/nginx.conf

FROM scratch AS web
COPY --from=tools /tools/ /
ENV API_UPSTREAM=api:3000 NGINX_RESOLVER=127.0.0.11
ARG APP_VERSION=0.1.1
LABEL org.opencontainers.image.title="fobu-web" org.opencontainers.image.version="${APP_VERSION}"
COPY --from=webfiles /rootfs/ /
COPY --from=build /src/apps/renderer/dist /usr/share/nginx/html
COPY --from=build /src/apps/builder/dist /usr/share/nginx/html/app
COPY --from=build /tmp/fobu-source.tar.gz /usr/share/nginx/html/
COPY LICENSE THIRD_PARTY_NOTICES.txt RUNTIME_NOTICES.txt /usr/share/nginx/html/
USER 101:101
EXPOSE 80
HEALTHCHECK --interval=10s --timeout=4s --start-period=5s --retries=3 CMD ["/bin/sh","-ec","body=$(wget -Y off -T 3 -qO- http://127.0.0.1/healthz); test \"$body\" = ok"]
CMD ["/bin/sh","/web-start.sh"]

FROM scratch AS api
COPY --from=tools /tools/ /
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
