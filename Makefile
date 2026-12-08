# EnterpriseX developer shortcuts. Windows users can run the underlying npm
# commands directly; every target is a thin wrapper around package.json.
.PHONY: help install dev db seed test build compose-up compose-down seed-docker backup logs

help:
	@echo "install       install api, web and finance dependencies"
	@echo "dev           run api (4000), finance (8005) and web (3100) together"
	@echo "db            start postgres + redis"
	@echo "seed          load demo data into the local database"
	@echo "test          api + web + finance test suites"
	@echo "build         compile api and web"
	@echo "compose-up    full docker stack (db, redis, finance, api, web)"
	@echo "seed-docker   load demo data into the docker stack"
	@echo "backup        pg_dump the compose database into ./backups"

install:
	npm run install:all

db:
	docker compose up -d db redis

dev:
	npm run dev:api & npm run dev:finance & npm run dev:web

seed:
	npm run db:seed

test:
	npm test && npm run test:finance

build:
	npm run build

compose-up:
	docker compose up -d --build

seed-docker:
	docker compose --profile seed run --rm seed

backup:
	./scripts/backup.sh

logs:
	docker compose logs -f --tail=100
