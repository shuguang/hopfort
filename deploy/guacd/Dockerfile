FROM docker.io/guacamole/guacd:1.6.0

USER root
RUN apt-get update \
    && apt-get install -y --no-install-recommends socat \
    && rm -rf /var/lib/apt/lists/* \
    && mkdir -p /run/hopfort \
    && chown 10001:10001 /run/hopfort \
    && chmod 0750 /run/hopfort

COPY entrypoint.sh /usr/local/bin/hopfort-guacd-entrypoint.sh
RUN chmod +x /usr/local/bin/hopfort-guacd-entrypoint.sh

ENTRYPOINT ["/usr/local/bin/hopfort-guacd-entrypoint.sh"]

