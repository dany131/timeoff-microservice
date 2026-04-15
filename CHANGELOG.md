# Changelog

All notable changes to this project will be documented in this file. See [standard-version](https://github.com/conventional-changelog/standard-version) for commit guidelines.

## 1.0.0 (2026-04-15)


### Features

* add admin endpoints for sync monitoring and manual resolution ([e9f46f1](https://github.com/YOURUSERNAME/timeoff-microservice/commit/e9f46f19ce7c5ddccfee43367a40ad4701b1c603))
* add balance API endpoints ([8243e56](https://github.com/YOURUSERNAME/timeoff-microservice/commit/8243e566f351804f8bbc7325862d44718f9c3beb))
* add database seed script with demo employees and requests ([f8acefc](https://github.com/YOURUSERNAME/timeoff-microservice/commit/f8acefc14ba578a209177858c46bf58e658b4846))
* add HCM DTOs and client module configuration ([7394e77](https://github.com/YOURUSERNAME/timeoff-microservice/commit/7394e771aa352298906eedfb7b22c06f5cae6f30))
* add HCM integration endpoints for batch sync and webhooks ([2e922a8](https://github.com/YOURUSERNAME/timeoff-microservice/commit/2e922a85b7a49a5699ef2cef744dbc6b3ccaf044))
* add health check endpoint with database and HCM sync indicators ([557b86c](https://github.com/YOURUSERNAME/timeoff-microservice/commit/557b86c6ac84fbd29658a842c1c55888c39be0d2))
* add request API endpoints with lifecycle management ([00a6bf7](https://github.com/YOURUSERNAME/timeoff-microservice/commit/00a6bf71c3d146298c6a91f6e321ee2dd29942ba))
* add shared enums, guards, interceptors, filters, and utilities ([fd03998](https://github.com/YOURUSERNAME/timeoff-microservice/commit/fd03998975d57c99694104db7de83b725e641756))
* add TypeORM entities for balance ledger, requests, sync log, idempotency ([9bec353](https://github.com/YOURUSERNAME/timeoff-microservice/commit/9bec35353503eb48ed0739f346fc97f031e1f002))
* configure app with Swagger/Scalar docs, helmet, CORS, and security ([87f79f4](https://github.com/YOURUSERNAME/timeoff-microservice/commit/87f79f4427eafda7f9562364c0ecc731ed2d47ca))
* implement balance service with staleness detection and three-part formula ([616b378](https://github.com/YOURUSERNAME/timeoff-microservice/commit/616b378bd827a57246d98839c96e0d118e913546))
* implement batch reconciliation algorithm with drift detection ([fa4ff15](https://github.com/YOURUSERNAME/timeoff-microservice/commit/fa4ff15c5822ea806d446b21260923f73f73693c))
* implement HCM API client with timeout and error classification ([9ffccae](https://github.com/YOURUSERNAME/timeoff-microservice/commit/9ffccaed5844b848e21c14518f79c529880e202e))
* implement idempotency service and interceptor ([5707744](https://github.com/YOURUSERNAME/timeoff-microservice/commit/5707744de33c53384cbad48a07bd6b6155b46550))
* implement request state machine with 8 states and balance side effects ([fca3ad2](https://github.com/YOURUSERNAME/timeoff-microservice/commit/fca3ad23b5f21c2676b0b8a8dd823cb00956cda9))
* implement write-through sync flow with exponential backoff retry ([15baf7c](https://github.com/YOURUSERNAME/timeoff-microservice/commit/15baf7c9148d7631a99c82f7f99f6b3dc57ea5ac))


### Tests

* add 111 integration tests covering hazards, edge cases, and authorization ([6bd15ff](https://github.com/YOURUSERNAME/timeoff-microservice/commit/6bd15ff9fbbf9f1d9aebbceff1d6c4f928ff9c63))
* add mock HCM server with 6 programmable behavior modes ([dffdec9](https://github.com/YOURUSERNAME/timeoff-microservice/commit/dffdec96fefe2cca9014639f9d19536f81de5c6e))
* add unit tests for state machine, balance, reconciler, and idempotency ([a128832](https://github.com/YOURUSERNAME/timeoff-microservice/commit/a128832efbfd8b807f80fb78b100f7f356018119))


### Documentation

* add GitHub repository link to README ([35b0360](https://github.com/YOURUSERNAME/timeoff-microservice/commit/35b0360c83b35cdacf37ebf9ba3d653305b61ac5))
* add TRD, test strategy, coverage proof, and comprehensive README ([254f556](https://github.com/YOURUSERNAME/timeoff-microservice/commit/254f55649341ccae46c87c03ec1f8856273599f2))

# Changelog

All notable changes to the Time-Off Microservice will be documented in this file.

This project adheres to [Semantic Versioning](https://semver.org/) and uses [Conventional Commits](https://www.conventionalcommits.org/) for automatic changelog generation.
