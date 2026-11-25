.PHONY: start stop

start:
	@python3 scripts/local-services.py start

stop:
	@python3 scripts/local-services.py stop
