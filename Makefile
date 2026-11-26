.PHONY: start codex-start ds-start stop

CODEX_PROFILE ?= default
DEEPSEEK_PROFILE ?= local-deepseek

start:
	@python3 scripts/local-services.py start

codex-start: export HIKARI_LOCAL_MODEL_PROFILE = $(CODEX_PROFILE)
codex-start:
	@python3 scripts/local-services.py start

ds-start: export HIKARI_LOCAL_MODEL_PROFILE = $(DEEPSEEK_PROFILE)
ds-start:
	@python3 scripts/local-services.py start

stop:
	@python3 scripts/local-services.py stop
