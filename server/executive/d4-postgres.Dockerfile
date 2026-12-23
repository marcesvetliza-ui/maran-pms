FROM postgres:18-bookworm AS postgres
# Fresh final stage: copying files does not inherit the upstream VOLUME metadata.
# Debian's merged-/usr layout provides the same loader/library paths.
FROM debian:bookworm-slim
COPY --from=postgres /usr/ /usr/
COPY --from=postgres /etc/ /etc/
RUN mkdir -p /docker-entrypoint-initdb.d /var/lib/postgresql /var/run/postgresql \
    && chown postgres:postgres /var/lib/postgresql /var/run/postgresql
COPY server/executive/d4-postgres.entry.sh /usr/local/bin/d4-postgres.entry.sh
ENV PATH=/usr/lib/postgresql/18/bin:$PATH PG_MAJOR=18 LANG=en_US.utf8 PGDATA=/tmp/d4-pgdata \
    POSTGRES_USER=lab_preparer POSTGRES_DB=xenia_lab_root POSTGRES_INITDB_ARGS=--auth-host=scram-sha-256
ENTRYPOINT ["bash","/usr/local/bin/d4-postgres.entry.sh"]
