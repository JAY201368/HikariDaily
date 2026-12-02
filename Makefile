.PHONY: start codex-start ds-start stop public-start public-stop public-restart

CODEX_PROFILE ?= default
DEEPSEEK_PROFILE ?= local-deepseek
PUBLIC_AGENT_PREFIX = top.jay2312.hikari-public-demo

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

public-start:
	@set -e; domain="gui/$$(id -u)"; \
	for agent in app tunnel; do \
		if [ "$$agent" = tunnel ]; then \
			python3 scripts/local-services.py wait-ready --url http://127.0.0.1:3310/ --timeout 45; \
		fi; \
		label="$(PUBLIC_AGENT_PREFIX).$$agent"; \
		if ! launchctl print "$$domain/$$label" >/dev/null 2>&1; then \
			launchctl bootstrap "$$domain" "$$HOME/Library/LaunchAgents/$$label.plist"; \
		fi; \
	done

public-stop:
	@set -e; domain="gui/$$(id -u)"; \
	for agent in tunnel app; do \
		label="$(PUBLIC_AGENT_PREFIX).$$agent"; \
		if launchctl print "$$domain/$$label" >/dev/null 2>&1; then \
			launchctl bootout "$$domain/$$label"; \
			attempts=0; \
			while launchctl print "$$domain/$$label" >/dev/null 2>&1; do \
				attempts=$$((attempts + 1)); \
				if [ "$$attempts" -ge 20 ]; then \
					printf '等待 %s 停止超时\n' "$$label" >&2; exit 1; \
				fi; \
				sleep 1; \
			done; \
		fi; \
	done

public-restart: public-stop
	@$(MAKE) public-start
