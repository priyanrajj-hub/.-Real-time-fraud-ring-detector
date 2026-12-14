SHELL := /usr/bin/env bash
.DEFAULT_GOAL := help

# Prefer native WSL docker if integrated; fall back to Windows Docker Desktop CLI
DOCKER ?= $(shell if docker version >/dev/null 2>&1; then echo "docker"; else echo "/mnt/c/Program Files/Docker/Docker/resources/bin/docker.exe"; fi)
CARGO ?= $(HOME)/.cargo/bin/cargo
UV ?= $(HOME)/.local/bin/uv

-include .env
export

POSTGRES_PORT ?= 5434
POSTGRES_DB ?= ringwatch
POSTGRES_USER ?= ringwatch
POSTGRES_PASSWORD ?= ringwatch_dev_change_me
DATABASE_URL ?= postgres://$(POSTGRES_USER):$(POSTGRES_PASSWORD)@127.0.0.1:$(POSTGRES_PORT)/$(POSTGRES_DB)

.PHONY: help up down logs ps migrate load-hi test-phase1 bench-sql fetch-ibm fetch-elliptic

help:
	@echo "RingWatch Makefile targets:"
	@echo "  make up            - Start Postgres & Redpanda via Docker Compose"
	@echo "  make down          - Stop Compose services"
	@echo "  make ps            - Show Compose container status"
	@echo "  make fetch-ibm     - Download IBM AML HI-Small dataset (requires Kaggle credentials)"
	@echo "  make fetch-elliptic- Download Elliptic++ dataset from official Google Drive folder"
	@echo "  make migrate       - Run SQL migrations via ringwatch-loader"
	@echo "  make load-hi       - Load HI-Small_Trans.csv idempotently into PostgreSQL"
	@echo "  make bench-sql     - Run EXPLAIN ANALYZE before/after indexing & concurrency checks"
	@echo "  make test-phase1   - Run Rust workspace + DB Phase 1 tests"

up:
	if docker version >/dev/null 2>&1; then \
		docker compose -p ringwatch -f docker-compose.yml up -d --wait; \
	else \
		"$(DOCKER)" compose -p ringwatch -f - up -d --wait < docker-compose.yml; \
	fi

down:
	if docker version >/dev/null 2>&1; then \
		docker compose -p ringwatch -f docker-compose.yml down; \
	else \
		"$(DOCKER)" compose -p ringwatch -f - down < docker-compose.yml; \
	fi

ps:
	if docker version >/dev/null 2>&1; then \
		docker compose -p ringwatch -f docker-compose.yml ps; \
	else \
		"$(DOCKER)" ps --filter "name=ringwatch"; \
	fi

logs:
	"$(DOCKER)" compose logs -f --tail=100

fetch-ibm:
	bash data/scripts/fetch_ibm_aml.sh

fetch-elliptic:
	bash data/scripts/fetch_elliptic_pp.sh

migrate:
	cd crates && "$(CARGO)" run --release -p ringwatch-loader -- migrate --database-url "$(DATABASE_URL)"

load-hi:
	cd crates && "$(CARGO)" run --release -p ringwatch-loader -- load-ibm \
		--database-url "$(DATABASE_URL)" \
		--dataset-id ibm_aml_hi_small \
		--csv ../data/raw/ibm_aml/HI-Small_Trans.csv

load-elliptic:
	cd crates && "$(CARGO)" run --release -p ringwatch-loader -- load-elliptic \
		--database-url "$(DATABASE_URL)" \
		--dataset-id elliptic_pp_tx \
		--data-dir ../data/raw/elliptic_pp

bench-sql:
	bash db/benchmarks/run_explain.sh "$(DATABASE_URL)"

test-phase1:
	cd crates && "$(CARGO)" test --workspace -- --nocapture
