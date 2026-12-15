# Changelog

All notable changes to the Ask O11y Grafana plugin will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.8.4](https://github.com/Consensys/ask-o11y-plugin/compare/v0.8.3...v0.8.4) (2026-12-15)


### Features

* **chat:** answer in Slack through a Socket Mode bridge ([#298](https://github.com/Consensys/ask-o11y-plugin/issues/298)) ([dde5e35](https://github.com/Consensys/ask-o11y-plugin/commit/dde5e35))
* **config:** add Graphiti image and Kubernetes manifests ([#299](https://github.com/Consensys/ask-o11y-plugin/issues/299)) ([81e3a53](https://github.com/Consensys/ask-o11y-plugin/commit/81e3a53))

## [0.8.3](https://github.com/Consensys/ask-o11y-plugin/compare/v0.8.2...v0.8.3) (2026-12-11)


### Bug Fixes

* **ci:** pin Go 1.26.12 and bump x/net for new advisories ([#296](https://github.com/Consensys/ask-o11y-plugin/issues/296)) ([a7f5027](https://github.com/Consensys/ask-o11y-plugin/commit/a7f5027))
* **mcp:** redact request URLs from transport errors and logs ([#296](https://github.com/Consensys/ask-o11y-plugin/issues/296)) ([a7f5027](https://github.com/Consensys/ask-o11y-plugin/commit/a7f5027))

## [0.8.2](https://github.com/Consensys/ask-o11y-plugin/compare/v0.8.1...v0.8.2) (2026-12-02)


### Bug Fixes

* **chat:** mark a cancelled run in the transcript and the shared view ([#293](https://github.com/Consensys/ask-o11y-plugin/issues/293)) ([5106030](https://github.com/Consensys/ask-o11y-plugin/commit/5106030))


## [0.8.1](https://github.com/Consensys/ask-o11y-plugin/compare/v0.8.0...v0.8.1) (2026-12-02)


### Features

* **chat:** pick a reasoning effort beside the model selector ([#290](https://github.com/Consensys/ask-o11y-plugin/issues/290)) ([e488935](https://github.com/Consensys/ask-o11y-plugin/commit/e488935))

### Bug Fixes

* **agent:** explain an oversized read_artifact response ([#291](https://github.com/Consensys/ask-o11y-plugin/issues/291)) ([6ed0fef](https://github.com/Consensys/ask-o11y-plugin/commit/6ed0fef))


## [0.8.0](https://github.com/Consensys/ask-o11y-plugin/compare/v0.7.0...v0.8.0) (2026-12-02)


### Features

* **chat:** workspace shell, evidence canvas, answer chrome and Grafana handoff ([#288](https://github.com/Consensys/ask-o11y-plugin/issues/288)) ([de4da18](https://github.com/Consensys/ask-o11y-plugin/commit/de4da18))


## [0.7.0](https://github.com/Consensys/ask-o11y-plugin/compare/v0.6.4...v0.7.0) (2026-12-01)


### ⚠ BREAKING CHANGES

* **config:** the `investigationPrompt` and `performancePrompt` jsonData fields are removed, and so are the six tool-truncation settings. Existing jsonData keys are ignored, not migrated. Evidence artifacts replace truncation and eviction summaries.

### Features

* **backend:** store large tool results as evidence artifacts, verify dashboard writes and state the search space ([#282](https://github.com/Consensys/ask-o11y-plugin/issues/282)) ([c4e6e8b](https://github.com/Consensys/ask-o11y-plugin/commit/c4e6e8b))
* **config:** group the settings tabs and remove the legacy prompt fields and six truncation controls ([#283](https://github.com/Consensys/ask-o11y-plugin/issues/283)) ([bdadb8e](https://github.com/Consensys/ask-o11y-plugin/commit/bdadb8e))
* **config:** one tab row of seven settings sections, titled cards, and saves that no longer reload the page ([#284](https://github.com/Consensys/ask-o11y-plugin/issues/284)) ([0f51127](https://github.com/Consensys/ask-o11y-plugin/commit/0f51127))


## [0.6.4](https://github.com/Consensys/ask-o11y-plugin/compare/v0.6.3...v0.6.4) (2026-12-01)


### Bug Fixes

* **deps:** patch critical and high frontend dependency advisories ([#278](https://github.com/Consensys/ask-o11y-plugin/issues/278)) ([53068e1](https://github.com/Consensys/ask-o11y-plugin/commit/53068e169345bf77e2e80338742ffe5b0eb0e98f))
* **oauth:** redact URLs in errors and namespace the result key ([#279](https://github.com/Consensys/ask-o11y-plugin/issues/279)) ([6568106](https://github.com/Consensys/ask-o11y-plugin/commit/6568106e9db86cdf143a90ec5fcf23bfec61c4af))

## [0.6.3](https://github.com/Consensys/ask-o11y-plugin/compare/v0.6.2...v0.6.3) (2026-11-25)


### Bug Fixes

* **config:** make plugin settings effective and safe ([#276](https://github.com/Consensys/ask-o11y-plugin/issues/276)) ([94f972d](https://github.com/Consensys/ask-o11y-plugin/commit/94f972d2ad02568e54b130b6fb2f4a6b310fa8ce))

## [0.6.2](https://github.com/Consensys/ask-o11y-plugin/compare/v0.6.1...v0.6.2) (2026-11-25)


### Features

* **chat:** theme-aware markdown and visible session load errors ([#274](https://github.com/Consensys/ask-o11y-plugin/issues/274)) ([9d7cdb1](https://github.com/Consensys/ask-o11y-plugin/commit/9d7cdb164d618c4095687f7091aa4dbcef8ed5b5))

## [0.6.1](https://github.com/Consensys/ask-o11y-plugin/compare/v0.6.0...v0.6.1) (2026-11-24)


### Bug Fixes

* **backend:** seed workflow org identity on admin routes ([#270](https://github.com/Consensys/ask-o11y-plugin/issues/270)) ([6df4f81](https://github.com/Consensys/ask-o11y-plugin/commit/6df4f81b363d10ed535a2c05f8937bc8e384fd8a))

## [0.6.0](https://github.com/Consensys/ask-o11y-plugin/compare/v0.5.1...v0.6.0) (2026-11-23)


### Features

* **backend:** run workflows per org with a redis entry store and admin routes ([#268](https://github.com/Consensys/ask-o11y-plugin/issues/268)) ([241d1b7](https://github.com/Consensys/ask-o11y-plugin/commit/241d1b7417ed23ba2eb1d641560ef1984c6f4dbc))

## [0.5.1](https://github.com/Consensys/ask-o11y-plugin/compare/v0.5.0...v0.5.1) (2026-11-23)


### Bug Fixes

* **backend:** always sample the agent run trace so API runs export ([#265](https://github.com/Consensys/ask-o11y-plugin/issues/265)) ([13cbbe0](https://github.com/Consensys/ask-o11y-plugin/commit/13cbbe0))

## [0.5.0](https://github.com/Consensys/ask-o11y-plugin/compare/v0.4.0...v0.5.0) (2026-11-23)


### Features

* **ui:** add workflow sessions, editor, and prompt links to the config tab ([#263](https://github.com/Consensys/ask-o11y-plugin/issues/263)) ([e37547e](https://github.com/Consensys/ask-o11y-plugin/commit/e37547e6d1b5a086bff5fb5152cf3388c59adc06))

## [0.4.0](https://github.com/Consensys/ask-o11y-plugin/compare/v0.3.30...v0.4.0) (2026-11-20)


### Features

* **backend:** add autonomous agent workflows scheduler, sessions, spawn, and watchdog ([#260](https://github.com/Consensys/ask-o11y-plugin/issues/260)) ([d650d40](https://github.com/Consensys/ask-o11y-plugin/commit/d650d4064824a63ca0194a1c9892e3fa9a75a0ea))
* **backend:** add workflows status api and config ui tab ([#261](https://github.com/Consensys/ask-o11y-plugin/issues/261)) ([91d858f](https://github.com/Consensys/ask-o11y-plugin/commit/91d858fb30329bc0ec4c8f8f2609f9faad9e8697))

## [0.3.30](https://github.com/Consensys/ask-o11y-plugin/compare/v0.3.29...v0.3.30) (2026-11-16)


### Bug Fixes

* **backend:** clear the Grafana catalog code rules ([#258](https://github.com/Consensys/ask-o11y-plugin/issues/258)) ([b425725](https://github.com/Consensys/ask-o11y-plugin/commit/b42572524be8527c5b078cb53ba31d8b546a0a3e))
* **mcp:** read the response limit from the Grafana config only ([6538332](https://github.com/Consensys/ask-o11y-plugin/commit/6538332))
* **oauth:** deliver the callback result through local storage ([e2c11af](https://github.com/Consensys/ask-o11y-plugin/commit/e2c11af))
* **ui:** read and write the session URL through locationService ([ba97712](https://github.com/Consensys/ask-o11y-plugin/commit/ba97712))
* **ui:** replace the native confirm with ConfirmModal ([61ebc82](https://github.com/Consensys/ask-o11y-plugin/commit/61ebc82))

## [0.3.29](https://github.com/Consensys/ask-o11y-plugin/compare/v0.3.28...v0.3.29) (2026-11-16)


### Bug Fixes

* **backend:** address the Grafana 0.3.27 review findings ([#255](https://github.com/Consensys/ask-o11y-plugin/issues/255)) ([eeadb22](https://github.com/Consensys/ask-o11y-plugin/commit/eeadb22ef969dcf198cfddc67539ecc39bf62028))

## [0.3.28](https://github.com/Consensys/ask-o11y-plugin/compare/v0.3.27...v0.3.28) (2026-11-13)


### Bug Fixes

* **backend:** keep complex sessions on the large model and stop guessed tool calls ([934f1bf](https://github.com/Consensys/ask-o11y-plugin/commit/934f1bf))
* build with Go 1.26.11 for GO-2026-6859 ([58bc12e](https://github.com/Consensys/ask-o11y-plugin/commit/58bc12e))

## [0.3.27](https://github.com/Consensys/ask-o11y-plugin/compare/v0.3.26...v0.3.27) (2026-11-06)


### Bug Fixes

* **backend:** pass the alert name separately from the NOC investigation prompt ([#250](https://github.com/Consensys/ask-o11y-plugin/issues/250)) ([daeaf7b](https://github.com/Consensys/ask-o11y-plugin/commit/daeaf7b7989c7fbc533f73fadc5eab2bcd6154fd))

## [0.3.26](https://github.com/Consensys/ask-o11y-plugin/compare/v0.3.25...v0.3.26) (2026-11-04)


### Bug Fixes

* **mcp:** refresh the MCP tool catalog after an unknown-tool failure ([#249](https://github.com/Consensys/ask-o11y-plugin/issues/249)) ([b523284](https://github.com/Consensys/ask-o11y-plugin/commit/b523284763dd1669772872864a3fe3e6d0d88fcd))

## [0.3.25](https://github.com/Consensys/ask-o11y-plugin/compare/v0.3.24...v0.3.25) (2026-11-04)


### Bug Fixes

* **main:** correct defects found by the retro-spec review ([#247](https://github.com/Consensys/ask-o11y-plugin/issues/247)) ([e2c9ffb](https://github.com/Consensys/ask-o11y-plugin/commit/e2c9ffb77020b350ff5eb6f030000047b1d97e2e))

## [0.3.24](https://github.com/Consensys/ask-o11y-plugin/compare/v0.3.23...v0.3.24) (2026-11-03)


### Features

* **backend:** discover MCP tools on demand to cut prompt size ([#244](https://github.com/Consensys/ask-o11y-plugin/issues/244)) ([39d61a7](https://github.com/Consensys/ask-o11y-plugin/commit/39d61a77cdb01fe0815ee37ba5b819f1dce4fa5a))
* **ui:** expose tool discovery settings and show activated tools ([#245](https://github.com/Consensys/ask-o11y-plugin/issues/245)) ([d366464](https://github.com/Consensys/ask-o11y-plugin/commit/d366464669c68daecb97a936789bdaaa2d52558c))


### Bug Fixes

* **backend:** accept the mcp-grafana v2 alerting tool names ([#243](https://github.com/Consensys/ask-o11y-plugin/issues/243)) ([db23278](https://github.com/Consensys/ask-o11y-plugin/commit/db23278f66623d676ab6eb0d7a28ea480731f5b3))

## [0.3.23](https://github.com/Consensys/ask-o11y-plugin/compare/v0.3.22...v0.3.23) (2026-10-28)


### Bug Fixes

* **deps:** clear catalog review findings for 0.3.23 ([#239](https://github.com/Consensys/ask-o11y-plugin/issues/239)) ([58d9d0f](https://github.com/Consensys/ask-o11y-plugin/commit/58d9d0fa1c472f4b21e6ac7f39023917160e95df))
* **security:** harden authz, rate limits and XSS defenses ([#237](https://github.com/Consensys/ask-o11y-plugin/issues/237)) ([a72f386](https://github.com/Consensys/ask-o11y-plugin/commit/a72f386e5763439c4ad1dfea48c7e0cd1b4f723e))

## [0.3.22](https://github.com/Consensys/ask-o11y-plugin/compare/v0.3.21...v0.3.22) (2026-09-25)


### Bug Fixes

* **backend:** keep evidence ids on evicted tool results ([#234](https://github.com/Consensys/ask-o11y-plugin/issues/234)) ([843e9ba](https://github.com/Consensys/ask-o11y-plugin/commit/843e9bac53ef84da85d977ce3c80a2464a2bfac4))

## [0.3.21](https://github.com/Consensys/ask-o11y-plugin/compare/v0.3.20...v0.3.21) (2026-09-25)


### Bug Fixes

* **backend:** ground rca evidence ids, keep repair prose, find service graph datasource ([#231](https://github.com/Consensys/ask-o11y-plugin/issues/231)) ([8ef914e](https://github.com/Consensys/ask-o11y-plugin/commit/8ef914e81ee8617357a997ef4b215ed4cdaa1d22))
* **backend:** model-agnostic requests, fewer turns, local dev stack ([#233](https://github.com/Consensys/ask-o11y-plugin/issues/233)) ([039ebeb](https://github.com/Consensys/ask-o11y-plugin/commit/039ebebdd38107d3ca4a1854b93abc9f1ec719d3))

## [0.3.20](https://github.com/Consensys/ask-o11y-plugin/compare/v0.3.19...v0.3.20) (2026-09-25)


### Bug Fixes

* **agent:** strip truncated rca-report blocks from final answers ([#229](https://github.com/Consensys/ask-o11y-plugin/issues/229)) ([621b387](https://github.com/Consensys/ask-o11y-plugin/commit/621b387d163f4f80928bab33a40377bc62fb1d10))

## [0.3.19](https://github.com/Consensys/ask-o11y-plugin/compare/v0.3.18...v0.3.19) (2026-09-25)


### Features

* **backend:** rca reasoning guards for accuracy and speed ([#228](https://github.com/Consensys/ask-o11y-plugin/issues/228)) ([047725b](https://github.com/Consensys/ask-o11y-plugin/commit/047725bc4586d2697e69748e82806f9052d12d7b))

## [0.3.18](https://github.com/Consensys/ask-o11y-plugin/compare/v0.3.17...v0.3.18) (2026-09-22)


### Bug Fixes

* **backend:** use max completion tokens ([#226](https://github.com/Consensys/ask-o11y-plugin/issues/226)) ([b1be8de](https://github.com/Consensys/ask-o11y-plugin/commit/b1be8de012eb70fab159885ecac8e4af468feed8))

## [0.3.17](https://github.com/Consensys/ask-o11y-plugin/compare/v0.3.16...v0.3.17) (2026-09-18)


### Features

* **chat:** rework bundled skills using grafana/skills as reference ([#224](https://github.com/Consensys/ask-o11y-plugin/issues/224)) ([670eedd](https://github.com/Consensys/ask-o11y-plugin/commit/670eedddf0565311bb307226dcfcff790cf7e821))

## [Unreleased]

### Added

* **skills:** new bundled skills `optimizing-metrics-cost` (cardinality/cost triage, label strategy, Adaptive Metrics guidance) and `writing-k6-tests` (k6 load-test scripts and Synthetic Monitoring check authoring)
* reference material for bundled skills: TraceQL, profile types, alerting anatomy, dashboard JSON
* `pkg/skills/bundled/NOTICE.md` crediting grafana/skills (Apache-2.0) for adapted content

### Changed

* **skills:** reworked all 8 bundled skills using [grafana/skills](https://github.com/grafana/skills) as reference — expanded PromQL/LogQL reference libraries, TraceQL and profile-interpretation guidance, alert-rule anatomy and "not firing" checklist, dashboard JSON/panel-selection guidance; descriptions rewritten as trigger phrases

## [0.3.16](https://github.com/Consensys/ask-o11y-plugin/compare/v0.3.15...v0.3.16) (2026-09-11)


### Bug Fixes

* make Redis rate-limit TTL atomic ([#217](https://github.com/Consensys/ask-o11y-plugin/issues/217)) ([517a48c](https://github.com/Consensys/ask-o11y-plugin/commit/517a48ccf1374f44d7636d472bf18aa0d063f383))
* preserve concurrent Redis session writes ([#218](https://github.com/Consensys/ask-o11y-plugin/issues/218)) ([6330f3f](https://github.com/Consensys/ask-o11y-plugin/commit/6330f3f1401be1c0f843a7816f83b5cb7ead069f))
* **skills:** use embed.FS methods instead of io/fs package calls ([#220](https://github.com/Consensys/ask-o11y-plugin/issues/220)) ([be34f87](https://github.com/Consensys/ask-o11y-plugin/commit/be34f8707a53db3d8e9d81c27ca433d9fb6ec46d))

## [0.3.15](https://github.com/Consensys/ask-o11y-plugin/compare/v0.3.14...v0.3.15) (2026-09-09)


### Features

* **config:** admin-configurable context-window management ([#216](https://github.com/Consensys/ask-o11y-plugin/issues/216)) ([0b52a34](https://github.com/Consensys/ask-o11y-plugin/commit/0b52a34bb4da2a3ab1154a4e2be6e78a95892098))

## [0.3.14](https://github.com/Consensys/ask-o11y-plugin/compare/v0.3.13...v0.3.14) (2026-09-08)


### Bug Fixes

* **mcp:** keep the sdk tracing middleware mid-chain via context enrichment ([#214](https://github.com/Consensys/ask-o11y-plugin/issues/214)) ([89b9a6a](https://github.com/Consensys/ask-o11y-plugin/commit/89b9a6afdce72e3e728ec13e4c6dbb2804ca915f))

## [0.3.13](https://github.com/Consensys/ask-o11y-plugin/compare/v0.3.12...v0.3.13) (2026-09-08)


### Features

* **mcp:** propagate W3C trace context on outgoing MCP requests ([8c5de3b](https://github.com/Consensys/ask-o11y-plugin/commit/8c5de3b8f1014b5e072071b2ebd971e4958bb597))
* **mcp:** propagate W3C trace context on outgoing MCP requests ([#212](https://github.com/Consensys/ask-o11y-plugin/issues/212)) ([033b883](https://github.com/Consensys/ask-o11y-plugin/commit/033b8836d6d3afd37bf76f68d32ad6b30bd26382))

## [0.3.12](https://github.com/Consensys/ask-o11y-plugin/compare/v0.3.11...v0.3.12) (2026-09-08)


### Performance Improvements

* **mcp:** configurable tool-call budget, inject current time, drop time & sequential-thinking tools ([#209](https://github.com/Consensys/ask-o11y-plugin/issues/209)) ([e61f8ac](https://github.com/Consensys/ask-o11y-plugin/commit/e61f8ac0933bf785f2fdf558c32f759a598007e7))

## [0.3.11](https://github.com/Consensys/ask-o11y-plugin/compare/v0.3.10...v0.3.11) (2026-09-07)


### Features

* skills ([#206](https://github.com/Consensys/ask-o11y-plugin/issues/206)) ([d098a99](https://github.com/Consensys/ask-o11y-plugin/commit/d098a99a625ddcf74cea065302b7d703a26a29f2))


### Bug Fixes

* **backend:** fail agent runs abandoned by a dead replica ([#203](https://github.com/Consensys/ask-o11y-plugin/issues/203)) ([daff5d1](https://github.com/Consensys/ask-o11y-plugin/commit/daff5d131d8f4996a8742e29d4bc95c31417d715))
* **backend:** fan out agent run events over redis pub/sub ([#202](https://github.com/Consensys/ask-o11y-plugin/issues/202)) ([4c92d98](https://github.com/Consensys/ask-o11y-plugin/commit/4c92d98546c39d89e7bfa9246a7a52dcd5d89951))
* **mcp:** build graphiti from source, drop unused provider extras (6.4GB -&gt; 218MB) ([#201](https://github.com/Consensys/ask-o11y-plugin/issues/201)) ([63493ee](https://github.com/Consensys/ask-o11y-plugin/commit/63493eef5184f693146f9c34905c67864ded936b))
* **mcp:** route local Graphiti through litellm, drop Ollama, fix config substitution ([#200](https://github.com/Consensys/ask-o11y-plugin/issues/200)) ([5646abc](https://github.com/Consensys/ask-o11y-plugin/commit/5646abc9e5981fd72e38cb429ce9264b3ea48f86))

## [0.3.10](https://github.com/Consensys/ask-o11y-plugin/compare/v0.3.9...v0.3.10) (2026-09-04)


### Features

* **mcp:** pin graphiti image, add community detection, auto-save, and retention TTLs ([#198](https://github.com/Consensys/ask-o11y-plugin/issues/198)) ([8ce432a](https://github.com/Consensys/ask-o11y-plugin/commit/8ce432a9a4cb9820868936abcd8eba76f9fc3ed5))


### Bug Fixes

* **doc:** add gcx guide ([#197](https://github.com/Consensys/ask-o11y-plugin/issues/197)) ([b115e8c](https://github.com/Consensys/ask-o11y-plugin/commit/b115e8ccd35b897966ad62ee7c40eee257e1fab0))

## [0.3.9](https://github.com/Consensys/ask-o11y-plugin/compare/v0.3.8...v0.3.9) (2026-09-01)


### Bug Fixes

* **deps:** override browserslist to patch CVE-2026-73088 and CVE-2026-73089 ([#193](https://github.com/Consensys/ask-o11y-plugin/issues/193)) ([8eafe1e](https://github.com/Consensys/ask-o11y-plugin/commit/8eafe1e830ca2a8476facd3c54ddb4fb02f16430))

## [0.3.8](https://github.com/Consensys/ask-o11y-plugin/compare/v0.3.7...v0.3.8) (2026-09-01)


### Bug Fixes

* **backend:** speed up alert-investigation runs (guardrails, async eviction, token accounting, metric-catalog caching) ([#191](https://github.com/Consensys/ask-o11y-plugin/issues/191)) ([a3da53e](https://github.com/Consensys/ask-o11y-plugin/commit/a3da53ef79b1af63bae6d0a56815a67d78e08ab2))

## [0.3.7](https://github.com/Consensys/ask-o11y-plugin/compare/v0.3.6...v0.3.7) (2026-08-31)


### Features

* **mcp:** per-user OAuth for external MCP servers ([#187](https://github.com/Consensys/ask-o11y-plugin/issues/187)) ([fbfcf9d](https://github.com/Consensys/ask-o11y-plugin/commit/fbfcf9da2be98207997ba228e7db3121e520ff48))


### Bug Fixes

* **backend:** cut agent loop token cost via context eviction and lower ceiling ([#189](https://github.com/Consensys/ask-o11y-plugin/issues/189)) ([974cac3](https://github.com/Consensys/ask-o11y-plugin/commit/974cac3eb1d81ccfeaaf3f59b7dbadcc308036fc))

## [0.3.6](https://github.com/Consensys/ask-o11y-plugin/compare/v0.3.5...v0.3.6) (2026-08-19)


### Bug Fixes

* **backend:** bump Go toolchain to 1.26.6, suppress gosec G404 false positive ([#186](https://github.com/Consensys/ask-o11y-plugin/issues/186)) ([1cea5de](https://github.com/Consensys/ask-o11y-plugin/commit/1cea5de012ffc56a0a38895c59377651006d1e86))

## [0.3.5](https://github.com/Consensys/ask-o11y-plugin/compare/v0.3.4...v0.3.5) (2026-08-19)


### Bug Fixes

* **deps:** correct metrics scrape endpoint, add privacy note, patch npm CVEs ([#183](https://github.com/Consensys/ask-o11y-plugin/issues/183)) ([e779007](https://github.com/Consensys/ask-o11y-plugin/commit/e779007c7cd35958e669e64baf01d1c144827e3f))
* **mcp:** encode binary content blocks ([#171](https://github.com/Consensys/ask-o11y-plugin/issues/171)) ([bdf6cb6](https://github.com/Consensys/ask-o11y-plugin/commit/bdf6cb69ebc2f583f528d601d7f21b68038c45c1))

## [0.3.4](https://github.com/Consensys/ask-o11y-plugin/compare/v0.3.3...v0.3.4) (2026-08-13)


### Features

* add per-user token metrics endpoint and chat message token footer ([#180](https://github.com/Consensys/ask-o11y-plugin/issues/180)) ([abe300b](https://github.com/Consensys/ask-o11y-plugin/commit/abe300b35f98a09a15b754623f0f95e690fc327e))


### Bug Fixes

* **chat:** improve session sidebar stats readability ([#181](https://github.com/Consensys/ask-o11y-plugin/issues/181)) ([26489ff](https://github.com/Consensys/ask-o11y-plugin/commit/26489ffbecd88808b80051c8da500b456fe3757d))

## [0.3.3](https://github.com/Consensys/ask-o11y-plugin/compare/v0.3.2...v0.3.3) (2026-08-11)


### Features

* **frontend:** support Grafana subpath deployments ([#175](https://github.com/Consensys/ask-o11y-plugin/issues/175)) ([cd3e739](https://github.com/Consensys/ask-o11y-plugin/commit/cd3e739b4d67d000cb5a021223651d7809a1e451))
* **session:** add per-session usage stats endpoint ([#176](https://github.com/Consensys/ask-o11y-plugin/issues/176)) ([b8d6871](https://github.com/Consensys/ask-o11y-plugin/commit/b8d68715083e4228868dc55730c9a66c3ea74abf))


### Bug Fixes

* **share:** apply Grafana subpath prefix to buildShareUrl() ([#178](https://github.com/Consensys/ask-o11y-plugin/issues/178)) ([34812eb](https://github.com/Consensys/ask-o11y-plugin/commit/34812eb536c231bb47878cc1fb3fb6a49ffca91e))

## [0.3.2](https://github.com/Consensys/ask-o11y-plugin/compare/v0.3.1...v0.3.2) (2026-08-03)


### Bug Fixes

* **backend:** bump Go toolchain and vulnerable deps flagged by catalog scan ([#167](https://github.com/Consensys/ask-o11y-plugin/issues/167)) ([04fbf63](https://github.com/Consensys/ask-o11y-plugin/commit/04fbf630b313d8fab6bd98871bcf5f95c17de693))

## [0.3.1](https://github.com/Consensys/ask-o11y-plugin/compare/v0.3.0...v0.3.1) (2026-08-03)


### Features

* add local Grafana endpoint override ([#159](https://github.com/Consensys/ask-o11y-plugin/issues/159)) ([42cbaf0](https://github.com/Consensys/ask-o11y-plugin/commit/42cbaf01adfe50cc921f7514ec504d245f410842))


### Bug Fixes

* **backend:** prevent truncated tool calls from poisoning LLM history ([#161](https://github.com/Consensys/ask-o11y-plugin/issues/161)) ([83137a2](https://github.com/Consensys/ask-o11y-plugin/commit/83137a2ff02519b20742d866a668d97b70da9281))
* **deps:** revert react-router-dom to v6 for @grafana/scenes compatibility ([#166](https://github.com/Consensys/ask-o11y-plugin/issues/166)) ([05847d3](https://github.com/Consensys/ask-o11y-plugin/commit/05847d34d96d5cf10ee52e3f7da0465f3632cc8f))

## [0.3.0](https://github.com/Consensys/ask-o11y-plugin/compare/v0.2.37...v0.3.0) (2026-07-21)


### Build System

* **deps:** migrate frontend to Grafana 13.x ([#156](https://github.com/Consensys/ask-o11y-plugin/issues/156)) ([80f5658](https://github.com/Consensys/ask-o11y-plugin/commit/80f56589d5190decd0aa8e2d0b754339490ed0e8))

## [0.2.37](https://github.com/Consensys/ask-o11y-plugin/compare/v0.2.36...v0.2.37) (2026-06-10)


### Bug Fixes

* namespace storage key ([2f62be7](https://github.com/Consensys/ask-o11y-plugin/commit/2f62be75178c2eb7d89d236281df6723b5a5990f))

## [0.2.36](https://github.com/Consensys/ask-o11y-plugin/compare/v0.2.35...v0.2.36) (2026-06-09)


### Bug Fixes

* **backend:** add prompt guardrails ([#144](https://github.com/Consensys/ask-o11y-plugin/issues/144)) ([a6f0aaa](https://github.com/Consensys/ask-o11y-plugin/commit/a6f0aaa9c06502fd1907fc4c1f27b586f67acfec))
* feedback UX quick wins, run-plan cleanup, and topology improvements ([#143](https://github.com/Consensys/ask-o11y-plugin/issues/143)) ([61d5515](https://github.com/Consensys/ask-o11y-plugin/commit/61d5515ee2d5c18256d402a886e0c59f9d4aaa89))

## [0.2.34](https://github.com/Consensys/ask-o11y-plugin/compare/v0.2.33...v0.2.34) (2026-06-03)

### Bug Fixes

- **agent:** remove legacy runtime mode and always emit structured agent events

## [0.2.32](https://github.com/Consensys/ask-o11y-plugin/compare/v0.2.31...v0.2.32) (2026-06-01)

### Bug Fixes

- **chat:** collapse evidence details by default and complete run progress on terminal events

## [0.2.31](https://github.com/Consensys/ask-o11y-plugin/compare/v0.2.30...v0.2.31) (2026-06-01)

### Bug Fixes

- **agent:** make approve-for-session tool grants session-scoped
- **chat:** collapse run progress details behind an expandable progress bar

## [0.2.30](https://github.com/Consensys/ask-o11y-plugin/compare/v0.2.29...v0.2.30) (2026-05-29)

### Bug Fixes

- **agent:** coordinate approval decisions through Redis across Grafana replicas
- **llm:** add retry, auto fallback, and safe diagnostics for Grafana LLM 500s

## [0.2.29](https://github.com/Consensys/ask-o11y-plugin/compare/v0.2.28...v0.2.29) (2026-05-29)

### Features

- **agent:** add approval-gated agent runtime, run traces, eval routes, model routing, and MCP risk classification
- **config:** rework plugin settings into Grafana-native tabs with MCP, service graph, prompt, runtime, and unsaved-change controls
- **docs:** refresh Marketplace README and screenshots with real dev-instance captures

## [0.2.28](https://github.com/Consensys/ask-o11y-plugin/compare/v0.2.27...v0.2.28) (2026-05-21)

### Features

- **chat:** add model selection for chat runs ([#141](https://github.com/Consensys/ask-o11y-plugin/issues/141)) ([705ddcd](https://github.com/Consensys/ask-o11y-plugin/commit/705ddcdf6df3858730e044a3aca97c56c446b60a))

## [0.2.27](https://github.com/Consensys/ask-o11y-plugin/compare/v0.2.26...v0.2.27) (2026-05-18)

### Bug Fixes

- **frontend:** scope plugin styles and use theme font size ([#139](https://github.com/Consensys/ask-o11y-plugin/issues/139)) ([b8655f9](https://github.com/Consensys/ask-o11y-plugin/commit/b8655f9c193a86dc178ae97c114cbb79b2fad222))

## [0.2.26](https://github.com/Consensys/ask-o11y-plugin/compare/v0.2.25...v0.2.26) (2026-05-13)

### Bug Fixes

- **frontend:** remove React 19 validator warnings ([#136](https://github.com/Consensys/ask-o11y-plugin/issues/136)) ([0b674fb](https://github.com/Consensys/ask-o11y-plugin/commit/0b674fb1bd523b05f17d084f55c27701d8aaa388))

## [0.2.25](https://github.com/Consensys/ask-o11y-plugin/compare/v0.2.24...v0.2.25) (2026-05-13)

### Bug Fixes

- **ui:** address Grafana review feedback ([#134](https://github.com/Consensys/ask-o11y-plugin/issues/134)) ([0eca65d](https://github.com/Consensys/ask-o11y-plugin/commit/0eca65d06589085cfaa8c97114f8e1c5cea8ed05))

## [0.2.24](https://github.com/Consensys/ask-o11y-plugin/compare/v0.2.23...v0.2.24) (2026-05-11)

### Bug Fixes

- address Grafana release blockers ([#130](https://github.com/Consensys/ask-o11y-plugin/issues/130)) ([d345ac9](https://github.com/Consensys/ask-o11y-plugin/commit/d345ac938a4b4ac2baad0d39a704b7b21030403c))

## [0.2.23](https://github.com/Consensys/ask-o11y-plugin/compare/v0.2.22...v0.2.23) (2026-05-04)

### Features

- **mcp:** per-server tool selection UI ([#129](https://github.com/Consensys/ask-o11y-plugin/issues/129)) ([7a2a969](https://github.com/Consensys/ask-o11y-plugin/commit/7a2a96922af55d2a907ee12587e6f4c631ace8bc))

## [0.2.22](https://github.com/Consensys/ask-o11y-plugin/compare/v0.2.21...v0.2.22) (2026-04-21)

### Features

- **backend:** add graphiti knowledge graph integration ([#119](https://github.com/Consensys/ask-o11y-plugin/issues/119)) ([835c040](https://github.com/Consensys/ask-o11y-plugin/commit/835c040bc1b09c0e46cf1523a0e26d95212de68c))
- **backend:** anti-hallucination safeguards and mcp transport retries ([#122](https://github.com/Consensys/ask-o11y-plugin/issues/122)) ([04b0f11](https://github.com/Consensys/ask-o11y-plugin/commit/04b0f11a76a1ce1ec3c704c230bc16aff78efe17))

### Bug Fixes

- **backend:** inject real datasource UIDs and discover list_datasources tool dynamically ([#125](https://github.com/Consensys/ask-o11y-plugin/issues/125)) ([bb0993c](https://github.com/Consensys/ask-o11y-plugin/commit/bb0993cc7e1fd5567a8505f51422758e1a5607dc))
- **mcp:** unblock streamable-http transport behind OAuth/CF gateways ([#123](https://github.com/Consensys/ask-o11y-plugin/issues/123)) ([b1ead68](https://github.com/Consensys/ask-o11y-plugin/commit/b1ead68ff1a9c6702874439ecc1bcea693902147))

## [0.2.21](https://github.com/Consensys/ask-o11y-plugin/compare/v0.2.20...v0.2.21) (2026-04-07)

### Bug Fixes

- use http client from grafana sdk everywhere ([#115](https://github.com/Consensys/ask-o11y-plugin/issues/115)) ([d35f851](https://github.com/Consensys/ask-o11y-plugin/commit/d35f85108556f5f01177d3f490afa994d5a4df96))

## [0.2.20](https://github.com/Consensys/ask-o11y-plugin/compare/v0.2.19...v0.2.20) (2026-04-02)

### Features

- **viz:** more trace viz and fix todays new vuln ([#113](https://github.com/Consensys/ask-o11y-plugin/issues/113)) ([b806658](https://github.com/Consensys/ask-o11y-plugin/commit/b806658ad9347dd10ac7c14f342e9bc311ff8d0e))

## [0.2.19](https://github.com/Consensys/ask-o11y-plugin/compare/v0.2.18...v0.2.19) (2026-04-01)

### Features

- **viz:** improve visualizations ([#109](https://github.com/Consensys/ask-o11y-plugin/issues/109)) ([fee8e28](https://github.com/Consensys/ask-o11y-plugin/commit/fee8e28e1676b10f45dd8949fc072ceb43fbd445))

## [0.2.18](https://github.com/Consensys/ask-o11y-plugin/compare/v0.2.17...v0.2.18) (2026-03-30)

### Features

- **chat:** tighten investigation and multi-turn agent prompts ([#102](https://github.com/Consensys/ask-o11y-plugin/issues/102)) ([f9fd9ab](https://github.com/Consensys/ask-o11y-plugin/commit/f9fd9abd8e38346460f9c2b5805f2a631bc68227))

### Bug Fixes

- **viz:** resolve datasources by Grafana default and optional ds uid ([#105](https://github.com/Consensys/ask-o11y-plugin/issues/105)) ([34ef96d](https://github.com/Consensys/ask-o11y-plugin/commit/34ef96d615cb43f517b8cb6ad45b43dd1d9cbfa3))

## [Unreleased]

### Fixed

- **viz:** resolve Prometheus, Loki, and Tempo datasources like Grafana defaults (and optional `ds` UID on code fences) instead of hardcoded names ([#104](https://github.com/Consensys/ask-o11y-plugin/issues/104))

## [0.2.17](https://github.com/Consensys/ask-o11y-plugin/compare/v0.2.16...v0.2.17) (2026-03-13)

### Features

- add attestation to artifact ([#2](https://github.com/Consensys/ask-o11y-plugin/issues/2)) ([99b0a07](https://github.com/Consensys/ask-o11y-plugin/commit/99b0a07cbec82a506b5cd619e2018c58dc226585))
- add custom loader with style ([#17](https://github.com/Consensys/ask-o11y-plugin/issues/17)) ([5b4abcc](https://github.com/Consensys/ask-o11y-plugin/commit/5b4abcc810b64632ba2dc0f1df83b4b3d8343999))
- add Right Side Panel ([#3](https://github.com/Consensys/ask-o11y-plugin/issues/3)) ([9bbf7c7](https://github.com/Consensys/ask-o11y-plugin/commit/9bbf7c7851c06611af84321d95abb98916adf498))
- **agent:** server-side agentic loop with detached execution and E2E test consolidation ([#46](https://github.com/Consensys/ask-o11y-plugin/issues/46)) ([c5fbe29](https://github.com/Consensys/ask-o11y-plugin/commit/c5fbe29383005d94e6713e3625916a8dbe54eb14))
- **agent:** use alert runbook annotation during investigation ([#57](https://github.com/Consensys/ask-o11y-plugin/issues/57)) ([3f1bc5d](https://github.com/Consensys/ask-o11y-plugin/commit/3f1bc5d7b695a2b7033d9a32d79c1bb3f7df29a4))
- **backend:** move agent loop logic server-side with template system and PromptEditor UI ([#53](https://github.com/Consensys/ask-o11y-plugin/issues/53)) ([f50ff9a](https://github.com/Consensys/ask-o11y-plugin/commit/f50ff9accfe79ac779663691fe02c7b5cd338921))
- **chat:** add alert investigation mode for one-click RCA ([#29](https://github.com/Consensys/ask-o11y-plugin/issues/29)) ([a0f129e](https://github.com/Consensys/ask-o11y-plugin/commit/a0f129e594e14e8cb5a8594f94681a5a47e8e2d0))
- **chat:** add OTEL tracing and Tempo to the agent loop ([#82](https://github.com/Consensys/ask-o11y-plugin/issues/82)) ([4037b68](https://github.com/Consensys/ask-o11y-plugin/commit/4037b68f5a9221e1f2c0f2ba365b59f740d80a07))
- **config:** store MCP server headers and Redis URL in secureJsonData ([#86](https://github.com/Consensys/ask-o11y-plugin/issues/86)) ([1038a49](https://github.com/Consensys/ask-o11y-plugin/commit/1038a499e05810b217fe651d78bf9a92244056a9))
- get ready for first release ([#1](https://github.com/Consensys/ask-o11y-plugin/issues/1)) ([bdd4c98](https://github.com/Consensys/ask-o11y-plugin/commit/bdd4c984bcbb7a732c783b1cdf1f5c80801dd22a))
- store sessions in the backend ([#6](https://github.com/Consensys/ask-o11y-plugin/issues/6)) ([4825a8e](https://github.com/Consensys/ask-o11y-plugin/commit/4825a8e4b35aa4f11464f19be33a24e738dedcaf))
- use scene for split view ([#15](https://github.com/Consensys/ask-o11y-plugin/issues/15)) ([62a8f4b](https://github.com/Consensys/ask-o11y-plugin/commit/62a8f4b23c306f7c7bb18f10b4f885b774e75bd8))

### Bug Fixes

- add orgID to share urls ([#18](https://github.com/Consensys/ask-o11y-plugin/issues/18)) ([b08a530](https://github.com/Consensys/ask-o11y-plugin/commit/b08a5304eb1c992ab7bf03db1beaeda49ba4dac2))
- allow plugin signing ([a52542c](https://github.com/Consensys/ask-o11y-plugin/commit/a52542c365a8084ef273debf6e2a8a8c33d61e22))
- allow signing ([a6e75ad](https://github.com/Consensys/ask-o11y-plugin/commit/a6e75ad6d965754e10a58bbe0ef3d8282bb2774f))
- **backend:** address Grafana review feedback for Go code quality ([#64](https://github.com/Consensys/ask-o11y-plugin/issues/64)) ([57b42f1](https://github.com/Consensys/ask-o11y-plugin/commit/57b42f1de27fc6a6ac462aa8d416c1cb6d47f29a))
- **backend:** fix unreliable session history in multi-replica Grafana deployments ([#69](https://github.com/Consensys/ask-o11y-plugin/issues/69)) ([876e939](https://github.com/Consensys/ask-o11y-plugin/commit/876e939d7b2650d19f4a253de597f3eac3486c4a))
- **backend:** make SA token fetch non-fatal and sanitize HTTP error messages ([#90](https://github.com/Consensys/ask-o11y-plugin/issues/90)) ([9c14ba6](https://github.com/Consensys/ask-o11y-plugin/commit/9c14ba6944fe44caab576a288b9bfc7b6b1d0a63))
- **build:** filter node_modules from Go manifest ([#71](https://github.com/Consensys/ask-o11y-plugin/issues/71)) ([881d928](https://github.com/Consensys/ask-o11y-plugin/commit/881d928b104eb666558187d3ef4fb38f6a422ea4))
- **chat:** add SSE idle timeout and allow new chat during generation ([#62](https://github.com/Consensys/ask-o11y-plugin/issues/62)) ([954437c](https://github.com/Consensys/ask-o11y-plugin/commit/954437c26fa8eff6e6040233739f6a6f55b5db72))
- **chat:** fix autoscroll not triggering after user scrolls up ([#78](https://github.com/Consensys/ask-o11y-plugin/issues/78)) ([4d4c618](https://github.com/Consensys/ask-o11y-plugin/commit/4d4c618cc964e682f9d1a292655e95017f3bb21b))
- **ci:** add fast-pass for release-please PRs ([49de748](https://github.com/Consensys/ask-o11y-plugin/commit/49de748180bf36106b6db55c8aacdca7e96c2827))
- **ci:** add workflow_dispatch trigger ([75c59b4](https://github.com/Consensys/ask-o11y-plugin/commit/75c59b4a5a6dbe5c6bf30d117354a3357615bb07))
- **ci:** allow 'main' scope for release-please PRs ([7aa127b](https://github.com/Consensys/ask-o11y-plugin/commit/7aa127bdd9169bf1d04285b0df476bdea69014a6))
- **ci:** make release-please PRs mergeable by skipping CI for non-code changes ([#35](https://github.com/Consensys/ask-o11y-plugin/issues/35)) ([73b1bea](https://github.com/Consensys/ask-o11y-plugin/commit/73b1bea8ef97753ba0c94d895742e03ba17b5ab5))
- **ci:** remove package.json from paths filter ([05ab8b4](https://github.com/Consensys/ask-o11y-plugin/commit/05ab8b421b744eed0da765ece0f3d8a2505b2d22))
- **config:** enhance claude setup ([7d76956](https://github.com/Consensys/ask-o11y-plugin/commit/7d769561158d91b883a7116ccd956c8c0711ddd2))
- **deps:** pin flatted to 3.3.3 to exclude Go files from manifest ([#75](https://github.com/Consensys/ask-o11y-plugin/issues/75)) ([c458ef4](https://github.com/Consensys/ask-o11y-plugin/commit/c458ef445c3078174bac19ad2df93ae989cab5f8))
- **mcp:** namespace mcp-tool-settings localStorage key with plugin ID ([#83](https://github.com/Consensys/ask-o11y-plugin/issues/83)) ([a1e8eef](https://github.com/Consensys/ask-o11y-plugin/commit/a1e8eef582a3e942a63ad6a86f26551f74a44a7a))
- **plugin:** change per-request MCP log statements from Info to Debug ([#84](https://github.com/Consensys/ask-o11y-plugin/issues/84)) ([dd8f4a3](https://github.com/Consensys/ask-o11y-plugin/commit/dd8f4a3270d44b713d2b4d40b1bca14fac56bc36))
- **release:** use PAT for release-please and skip GitHub Release creation ([#37](https://github.com/Consensys/ask-o11y-plugin/issues/37)) ([fc6014a](https://github.com/Consensys/ask-o11y-plugin/commit/fc6014ae1b566c496c9dd977310b5808ce190656))
- **release:** use simple tag format (v0.2.5 not ask-o11y-plugin-v0.2.5) ([e84de65](https://github.com/Consensys/ask-o11y-plugin/commit/e84de653f788fcb4cc23b87d893d135107abf7d2))
- share banner and limit tabs ([#19](https://github.com/Consensys/ask-o11y-plugin/issues/19)) ([51b491d](https://github.com/Consensys/ask-o11y-plugin/commit/51b491de35707265d26ebdefcc414ccb6386323c))
- side panel disappearing after each new question ([#16](https://github.com/Consensys/ask-o11y-plugin/issues/16)) ([527287d](https://github.com/Consensys/ask-o11y-plugin/commit/527287d73a8f55dbc79cb33284188b20059d8594))
- **side-panel:** open panel when links appear after session load or hard refresh ([#79](https://github.com/Consensys/ask-o11y-plugin/issues/79)) ([fb4d87d](https://github.com/Consensys/ask-o11y-plugin/commit/fb4d87ded77a702e5d55dff1290228f4a9a67204))
- **ui:** remove all console.\* calls from shipped frontend code ([#91](https://github.com/Consensys/ask-o11y-plugin/issues/91)) ([61f59a1](https://github.com/Consensys/ask-o11y-plugin/commit/61f59a1b340e5f05ecf62726c270b5b5660acd95))
- **ui:** replace hardcoded colors and fixed pixel widths with Grafana theme abstractions ([#87](https://github.com/Consensys/ask-o11y-plugin/issues/87)) ([5f64b38](https://github.com/Consensys/ask-o11y-plugin/commit/5f64b3840a0f18b55f85500eb1ca94d107595c94))
- **ui:** resolve chat UX issues and frontend code quality ([#66](https://github.com/Consensys/ask-o11y-plugin/issues/66)) ([5ec62dc](https://github.com/Consensys/ask-o11y-plugin/commit/5ec62dc2ed597f905734e4bf8f76b3e3a0dc9082))
- version ([#28](https://github.com/Consensys/ask-o11y-plugin/issues/28)) ([0f9b584](https://github.com/Consensys/ask-o11y-plugin/commit/0f9b584ad65b44d3f36c8d8704a0b5736880e3d2))

### Reverts

- restore skip-github-release in release-please config ([#73](https://github.com/Consensys/ask-o11y-plugin/issues/73)) ([911b72f](https://github.com/Consensys/ask-o11y-plugin/commit/911b72f4812feb42fc4d765ea20fb5d103637f3e))

## [0.2.16](https://github.com/Consensys/ask-o11y-plugin/compare/v0.2.15...v0.2.16) (2026-03-13)

### Bug Fixes

- allow plugin signing ([a52542c](https://github.com/Consensys/ask-o11y-plugin/commit/a52542c365a8084ef273debf6e2a8a8c33d61e22))
- allow signing ([a6e75ad](https://github.com/Consensys/ask-o11y-plugin/commit/a6e75ad6d965754e10a58bbe0ef3d8282bb2774f))

## [0.2.15](https://github.com/Consensys/ask-o11y-plugin/compare/v0.2.14...v0.2.15) (2026-03-12)

### Bug Fixes

- **backend:** make SA token fetch non-fatal and sanitize HTTP error messages ([#90](https://github.com/Consensys/ask-o11y-plugin/issues/90)) ([9c14ba6](https://github.com/Consensys/ask-o11y-plugin/commit/9c14ba6944fe44caab576a288b9bfc7b6b1d0a63))
- **ui:** remove all console.\* calls from shipped frontend code ([#91](https://github.com/Consensys/ask-o11y-plugin/issues/91)) ([61f59a1](https://github.com/Consensys/ask-o11y-plugin/commit/61f59a1b340e5f05ecf62726c270b5b5660acd95))

## [0.2.14](https://github.com/Consensys/ask-o11y-plugin/compare/v0.2.13...v0.2.14) (2026-03-11)

### Features

- **chat:** add OTEL tracing and Tempo to the agent loop ([#82](https://github.com/Consensys/ask-o11y-plugin/issues/82)) ([4037b68](https://github.com/Consensys/ask-o11y-plugin/commit/4037b68f5a9221e1f2c0f2ba365b59f740d80a07))
- **config:** store MCP server headers and Redis URL in secureJsonData ([#86](https://github.com/Consensys/ask-o11y-plugin/issues/86)) ([1038a49](https://github.com/Consensys/ask-o11y-plugin/commit/1038a499e05810b217fe651d78bf9a92244056a9))

### Bug Fixes

- **chat:** add SSE idle timeout and allow new chat during generation ([#62](https://github.com/Consensys/ask-o11y-plugin/issues/62)) ([954437c](https://github.com/Consensys/ask-o11y-plugin/commit/954437c26fa8eff6e6040233739f6a6f55b5db72))
- **mcp:** namespace mcp-tool-settings localStorage key with plugin ID ([#83](https://github.com/Consensys/ask-o11y-plugin/issues/83)) ([a1e8eef](https://github.com/Consensys/ask-o11y-plugin/commit/a1e8eef582a3e942a63ad6a86f26551f74a44a7a))
- **plugin:** change per-request MCP log statements from Info to Debug ([#84](https://github.com/Consensys/ask-o11y-plugin/issues/84)) ([dd8f4a3](https://github.com/Consensys/ask-o11y-plugin/commit/dd8f4a3270d44b713d2b4d40b1bca14fac56bc36))
- **ui:** replace hardcoded colors and fixed pixel widths with Grafana theme abstractions ([#87](https://github.com/Consensys/ask-o11y-plugin/issues/87)) ([5f64b38](https://github.com/Consensys/ask-o11y-plugin/commit/5f64b3840a0f18b55f85500eb1ca94d107595c94))

## [0.2.13](https://github.com/Consensys/ask-o11y-plugin/compare/v0.2.12...v0.2.13) (2026-03-09)

### Bug Fixes

- **chat:** fix autoscroll not triggering after user scrolls up ([#78](https://github.com/Consensys/ask-o11y-plugin/issues/78)) ([4d4c618](https://github.com/Consensys/ask-o11y-plugin/commit/4d4c618cc964e682f9d1a292655e95017f3bb21b))
- **side-panel:** open panel when links appear after session load or hard refresh ([#79](https://github.com/Consensys/ask-o11y-plugin/issues/79)) ([fb4d87d](https://github.com/Consensys/ask-o11y-plugin/commit/fb4d87ded77a702e5d55dff1290228f4a9a67204))

## [0.2.12](https://github.com/Consensys/ask-o11y-plugin/compare/v0.2.11...v0.2.12) (2026-03-06)

### Bug Fixes

- **deps:** pin flatted to 3.3.3 to exclude Go files from manifest ([#75](https://github.com/Consensys/ask-o11y-plugin/issues/75)) ([c458ef4](https://github.com/Consensys/ask-o11y-plugin/commit/c458ef4))

## [0.2.11](https://github.com/Consensys/ask-o11y-plugin/compare/v0.2.10...v0.2.11) (2026-03-06)

### Bug Fixes

- **build:** filter node_modules from Go manifest ([#71](https://github.com/Consensys/ask-o11y-plugin/issues/71)) ([881d928](https://github.com/Consensys/ask-o11y-plugin/commit/881d928b104eb666558187d3ef4fb38f6a422ea4))

### Reverts

- restore skip-github-release in release-please config ([#73](https://github.com/Consensys/ask-o11y-plugin/issues/73)) ([911b72f](https://github.com/Consensys/ask-o11y-plugin/commit/911b72f4812feb42fc4d765ea20fb5d103637f3e))

## [0.2.10](https://github.com/Consensys/ask-o11y-plugin/compare/v0.2.9...v0.2.10) (2026-03-04)

### Bug Fixes

- **backend:** fix unreliable session history in multi-replica Grafana deployments ([#69](https://github.com/Consensys/ask-o11y-plugin/issues/69)) ([876e939](https://github.com/Consensys/ask-o11y-plugin/commit/876e939d7b2650d19f4a253de597f3eac3486c4a))

## [0.2.9](https://github.com/Consensys/ask-o11y-plugin/compare/v0.2.8...v0.2.9) (2026-03-03)

### Features

- **agent:** use alert runbook annotation during investigation ([#57](https://github.com/Consensys/ask-o11y-plugin/issues/57)) ([3f1bc5d](https://github.com/Consensys/ask-o11y-plugin/commit/3f1bc5d7b695a2b7033d9a32d79c1bb3f7df29a4))

### Bug Fixes

- **backend:** address Grafana review feedback for Go code quality ([#64](https://github.com/Consensys/ask-o11y-plugin/issues/64)) ([57b42f1](https://github.com/Consensys/ask-o11y-plugin/commit/57b42f1de27fc6a6ac462aa8d416c1cb6d47f29a))
- **ui:** resolve chat UX issues and frontend code quality ([#66](https://github.com/Consensys/ask-o11y-plugin/issues/66)) ([5ec62dc](https://github.com/Consensys/ask-o11y-plugin/commit/5ec62dc2ed597f905734e4bf8f76b3e3a0dc9082))

## [0.2.8](https://github.com/Consensys/ask-o11y-plugin/compare/v0.2.7...v0.2.8) (2026-02-18)

### Features

- **backend:** move agent loop logic server-side with template system and PromptEditor UI ([#53](https://github.com/Consensys/ask-o11y-plugin/issues/53)) ([f50ff9a](https://github.com/Consensys/ask-o11y-plugin/commit/f50ff9accfe79ac779663691fe02c7b5cd338921))

## [0.2.7](https://github.com/Consensys/ask-o11y-plugin/compare/v0.2.6...v0.2.7) (2026-02-14)

### Features

- **agent:** server-side agentic loop with detached execution and E2E test consolidation ([#46](https://github.com/Consensys/ask-o11y-plugin/issues/46)) ([c5fbe29](https://github.com/Consensys/ask-o11y-plugin/commit/c5fbe29383005d94e6713e3625916a8dbe54eb14))

### Bug Fixes

- **config:** enhance claude setup ([7d76956](https://github.com/Consensys/ask-o11y-plugin/commit/7d769561158d91b883a7116ccd956c8c0711ddd2))

## [0.2.6](https://github.com/Consensys/ask-o11y-plugin/compare/v0.2.5...v0.2.6) (2026-02-06)

### Features

- add attestation to artifact ([#2](https://github.com/Consensys/ask-o11y-plugin/issues/2)) ([99b0a07](https://github.com/Consensys/ask-o11y-plugin/commit/99b0a07cbec82a506b5cd619e2018c58dc226585))
- add custom loader with style ([#17](https://github.com/Consensys/ask-o11y-plugin/issues/17)) ([5b4abcc](https://github.com/Consensys/ask-o11y-plugin/commit/5b4abcc810b64632ba2dc0f1df83b4b3d8343999))
- add Right Side Panel ([#3](https://github.com/Consensys/ask-o11y-plugin/issues/3)) ([9bbf7c7](https://github.com/Consensys/ask-o11y-plugin/commit/9bbf7c7851c06611af84321d95abb98916adf498))
- **chat:** add alert investigation mode for one-click RCA ([#29](https://github.com/Consensys/ask-o11y-plugin/issues/29)) ([a0f129e](https://github.com/Consensys/ask-o11y-plugin/commit/a0f129e594e14e8cb5a8594f94681a5a47e8e2d0))
- get ready for first release ([#1](https://github.com/Consensys/ask-o11y-plugin/issues/1)) ([bdd4c98](https://github.com/Consensys/ask-o11y-plugin/commit/bdd4c984bcbb7a732c783b1cdf1f5c80801dd22a))
- store sessions in the backend ([#6](https://github.com/Consensys/ask-o11y-plugin/issues/6)) ([4825a8e](https://github.com/Consensys/ask-o11y-plugin/commit/4825a8e4b35aa4f11464f19be33a24e738dedcaf))
- use scene for split view ([#15](https://github.com/Consensys/ask-o11y-plugin/issues/15)) ([62a8f4b](https://github.com/Consensys/ask-o11y-plugin/commit/62a8f4b23c306f7c7bb18f10b4f885b774e75bd8))

### Bug Fixes

- add orgID to share urls ([#18](https://github.com/Consensys/ask-o11y-plugin/issues/18)) ([b08a530](https://github.com/Consensys/ask-o11y-plugin/commit/b08a5304eb1c992ab7bf03db1beaeda49ba4dac2))
- **ci:** add fast-pass for release-please PRs ([49de748](https://github.com/Consensys/ask-o11y-plugin/commit/49de748180bf36106b6db55c8aacdca7e96c2827))
- **ci:** add workflow_dispatch trigger ([75c59b4](https://github.com/Consensys/ask-o11y-plugin/commit/75c59b4a5a6dbe5c6bf30d117354a3357615bb07))
- **ci:** allow 'main' scope for release-please PRs ([7aa127b](https://github.com/Consensys/ask-o11y-plugin/commit/7aa127bdd9169bf1d04285b0df476bdea69014a6))
- **ci:** make release-please PRs mergeable by skipping CI for non-code changes ([#35](https://github.com/Consensys/ask-o11y-plugin/issues/35)) ([73b1bea](https://github.com/Consensys/ask-o11y-plugin/commit/73b1bea8ef97753ba0c94d895742e03ba17b5ab5))
- **ci:** remove package.json from paths filter ([05ab8b4](https://github.com/Consensys/ask-o11y-plugin/commit/05ab8b421b744eed0da765ece0f3d8a2505b2d22))
- **release:** use PAT for release-please and skip GitHub Release creation ([#37](https://github.com/Consensys/ask-o11y-plugin/issues/37)) ([fc6014a](https://github.com/Consensys/ask-o11y-plugin/commit/fc6014ae1b566c496c9dd977310b5808ce190656))
- **release:** use simple tag format (v0.2.5 not ask-o11y-plugin-v0.2.5) ([e84de65](https://github.com/Consensys/ask-o11y-plugin/commit/e84de653f788fcb4cc23b87d893d135107abf7d2))
- share banner and limit tabs ([#19](https://github.com/Consensys/ask-o11y-plugin/issues/19)) ([51b491d](https://github.com/Consensys/ask-o11y-plugin/commit/51b491de35707265d26ebdefcc414ccb6386323c))
- side panel disappearing after each new question ([#16](https://github.com/Consensys/ask-o11y-plugin/issues/16)) ([527287d](https://github.com/Consensys/ask-o11y-plugin/commit/527287d73a8f55dbc79cb33284188b20059d8594))
- version ([#28](https://github.com/Consensys/ask-o11y-plugin/issues/28)) ([0f9b584](https://github.com/Consensys/ask-o11y-plugin/commit/0f9b584ad65b44d3f36c8d8704a0b5736880e3d2))

## [0.2.5](https://github.com/Consensys/ask-o11y-plugin/compare/v0.2.4...v0.2.5) (2026-02-06)

### Features

- add attestation to artifact ([#2](https://github.com/Consensys/ask-o11y-plugin/issues/2)) ([99b0a07](https://github.com/Consensys/ask-o11y-plugin/commit/99b0a07cbec82a506b5cd619e2018c58dc226585))
- add custom loader with style ([#17](https://github.com/Consensys/ask-o11y-plugin/issues/17)) ([5b4abcc](https://github.com/Consensys/ask-o11y-plugin/commit/5b4abcc810b64632ba2dc0f1df83b4b3d8343999))
- add Right Side Panel ([#3](https://github.com/Consensys/ask-o11y-plugin/issues/3)) ([9bbf7c7](https://github.com/Consensys/ask-o11y-plugin/commit/9bbf7c7851c06611af84321d95abb98916adf498))
- **chat:** add alert investigation mode for one-click RCA ([#29](https://github.com/Consensys/ask-o11y-plugin/issues/29)) ([a0f129e](https://github.com/Consensys/ask-o11y-plugin/commit/a0f129e594e14e8cb5a8594f94681a5a47e8e2d0))
- get ready for first release ([#1](https://github.com/Consensys/ask-o11y-plugin/issues/1)) ([bdd4c98](https://github.com/Consensys/ask-o11y-plugin/commit/bdd4c984bcbb7a732c783b1cdf1f5c80801dd22a))
- store sessions in the backend ([#6](https://github.com/Consensys/ask-o11y-plugin/issues/6)) ([4825a8e](https://github.com/Consensys/ask-o11y-plugin/commit/4825a8e4b35aa4f11464f19be33a24e738dedcaf))
- use scene for split view ([#15](https://github.com/Consensys/ask-o11y-plugin/issues/15)) ([62a8f4b](https://github.com/Consensys/ask-o11y-plugin/commit/62a8f4b23c306f7c7bb18f10b4f885b774e75bd8))

### Bug Fixes

- add orgID to share urls ([#18](https://github.com/Consensys/ask-o11y-plugin/issues/18)) ([b08a530](https://github.com/Consensys/ask-o11y-plugin/commit/b08a5304eb1c992ab7bf03db1beaeda49ba4dac2))
- **ci:** add fast-pass for release-please PRs ([49de748](https://github.com/Consensys/ask-o11y-plugin/commit/49de748180bf36106b6db55c8aacdca7e96c2827))
- **ci:** add workflow_dispatch trigger ([75c59b4](https://github.com/Consensys/ask-o11y-plugin/commit/75c59b4a5a6dbe5c6bf30d117354a3357615bb07))
- **ci:** allow 'main' scope for release-please PRs ([7aa127b](https://github.com/Consensys/ask-o11y-plugin/commit/7aa127bdd9169bf1d04285b0df476bdea69014a6))
- **ci:** make release-please PRs mergeable by skipping CI for non-code changes ([#35](https://github.com/Consensys/ask-o11y-plugin/issues/35)) ([73b1bea](https://github.com/Consensys/ask-o11y-plugin/commit/73b1bea8ef97753ba0c94d895742e03ba17b5ab5))
- **ci:** remove package.json from paths filter ([05ab8b4](https://github.com/Consensys/ask-o11y-plugin/commit/05ab8b421b744eed0da765ece0f3d8a2505b2d22))
- **release:** use simple tag format (v0.2.5 not ask-o11y-plugin-v0.2.5) ([e84de65](https://github.com/Consensys/ask-o11y-plugin/commit/e84de653f788fcb4cc23b87d893d135107abf7d2))
- share banner and limit tabs ([#19](https://github.com/Consensys/ask-o11y-plugin/issues/19)) ([51b491d](https://github.com/Consensys/ask-o11y-plugin/commit/51b491de35707265d26ebdefcc414ccb6386323c))
- side panel disappearing after each new question ([#16](https://github.com/Consensys/ask-o11y-plugin/issues/16)) ([527287d](https://github.com/Consensys/ask-o11y-plugin/commit/527287d73a8f55dbc79cb33284188b20059d8594))
- version ([#28](https://github.com/Consensys/ask-o11y-plugin/issues/28)) ([0f9b584](https://github.com/Consensys/ask-o11y-plugin/commit/0f9b584ad65b44d3f36c8d8704a0b5736880e3d2))

## [0.2.4](https://github.com/Consensys/ask-o11y-plugin/compare/ask-o11y-plugin-v0.2.3...ask-o11y-plugin-v0.2.4) (2026-02-05)

### Features

- add attestation to artifact ([#2](https://github.com/Consensys/ask-o11y-plugin/issues/2)) ([99b0a07](https://github.com/Consensys/ask-o11y-plugin/commit/99b0a07cbec82a506b5cd619e2018c58dc226585))
- add custom loader with style ([#17](https://github.com/Consensys/ask-o11y-plugin/issues/17)) ([5b4abcc](https://github.com/Consensys/ask-o11y-plugin/commit/5b4abcc810b64632ba2dc0f1df83b4b3d8343999))
- add Right Side Panel ([#3](https://github.com/Consensys/ask-o11y-plugin/issues/3)) ([9bbf7c7](https://github.com/Consensys/ask-o11y-plugin/commit/9bbf7c7851c06611af84321d95abb98916adf498))
- **chat:** add alert investigation mode for one-click RCA ([#29](https://github.com/Consensys/ask-o11y-plugin/issues/29)) ([a0f129e](https://github.com/Consensys/ask-o11y-plugin/commit/a0f129e594e14e8cb5a8594f94681a5a47e8e2d0))
- get ready for first release ([#1](https://github.com/Consensys/ask-o11y-plugin/issues/1)) ([bdd4c98](https://github.com/Consensys/ask-o11y-plugin/commit/bdd4c984bcbb7a732c783b1cdf1f5c80801dd22a))
- store sessions in the backend ([#6](https://github.com/Consensys/ask-o11y-plugin/issues/6)) ([4825a8e](https://github.com/Consensys/ask-o11y-plugin/commit/4825a8e4b35aa4f11464f19be33a24e738dedcaf))
- use scene for split view ([#15](https://github.com/Consensys/ask-o11y-plugin/issues/15)) ([62a8f4b](https://github.com/Consensys/ask-o11y-plugin/commit/62a8f4b23c306f7c7bb18f10b4f885b774e75bd8))

### Bug Fixes

- add orgID to share urls ([#18](https://github.com/Consensys/ask-o11y-plugin/issues/18)) ([b08a530](https://github.com/Consensys/ask-o11y-plugin/commit/b08a5304eb1c992ab7bf03db1beaeda49ba4dac2))
- **ci:** add fast-pass for release-please PRs ([49de748](https://github.com/Consensys/ask-o11y-plugin/commit/49de748180bf36106b6db55c8aacdca7e96c2827))
- **ci:** allow 'main' scope for release-please PRs ([7aa127b](https://github.com/Consensys/ask-o11y-plugin/commit/7aa127bdd9169bf1d04285b0df476bdea69014a6))
- share banner and limit tabs ([#19](https://github.com/Consensys/ask-o11y-plugin/issues/19)) ([51b491d](https://github.com/Consensys/ask-o11y-plugin/commit/51b491de35707265d26ebdefcc414ccb6386323c))
- side panel disappearing after each new question ([#16](https://github.com/Consensys/ask-o11y-plugin/issues/16)) ([527287d](https://github.com/Consensys/ask-o11y-plugin/commit/527287d73a8f55dbc79cb33284188b20059d8594))
- version ([#28](https://github.com/Consensys/ask-o11y-plugin/issues/28)) ([0f9b584](https://github.com/Consensys/ask-o11y-plugin/commit/0f9b584ad65b44d3f36c8d8704a0b5736880e3d2))

## [0.1.0] - 2026-01-XX

Initial release of Ask O11y - AI-powered observability assistant for Grafana.

### Added

#### Core Features

- **Natural Language Query Interface**: Conversational AI assistant for querying metrics, logs, and traces
- **Real-time Streaming Responses**: Live LLM responses with tool execution status updates
- **Interactive Visualizations**: 8 chart types (time series, stats, gauge, table, pie, bar, heatmap, histogram)
- **On-the-fly Visualization Switching**: Change chart types without re-running queries
- **Session Management**: Persistent chat sessions with localStorage support
- **Quick Suggestions**: Context-aware query suggestions based on Grafana environment

#### MCP Integration

- **Model Context Protocol Support**: Integration with MCP servers for extensible tool capabilities
- **56+ Grafana Tools**: Complete dashboard, datasource, alerting, and query management
- **Multiple Transport Types**: Standard MCP, OpenAPI/REST, SSE streaming, HTTP streamable
- **Dynamic Tool Discovery**: Automatic detection of available tools from configured MCP servers
- **Multi-server Aggregation**: Proxy and aggregate tools from multiple MCP servers

#### Security & Access Control

- **Role-Based Access Control (RBAC)**: Admin/Editor full access (56 tools), Viewer read-only (45 tools)
- **Multi-tenant Organization Isolation**: Secure data isolation per user, with sessions organized by organization
- **Grafana Permission Integration**: Respects existing Grafana datasource permissions
- **Secure Credential Storage**: Integration with Grafana's secure storage mechanisms

#### Visualization Features

- **Time Range Controls**: Built-in time picker with common presets
- **Auto-refresh**: Configurable intervals from 5 seconds to 1 hour
- **Query Export**: Copy PromQL/LogQL/TraceQL queries to clipboard
- **Theme Support**: Automatic light/dark theme integration
- **Expandable Charts**: Full-screen chart analysis mode
- **Responsive Design**: Mobile and desktop optimized layouts

#### Developer Experience

- **TypeScript**: Strict type checking with comprehensive type definitions
- **React 18**: Modern React with hooks and functional components
- **Tailwind CSS**: Utility-first styling with Grafana theme integration
- **Go Backend**: High-performance MCP proxy server
- **Comprehensive Testing**: Unit tests (Jest), E2E tests (Playwright), Go tests
- **Hot Module Reload**: Fast development workflow with webpack dev server

#### Data Source Support

- **Prometheus**: PromQL query execution with metric visualization
- **Loki**: LogQL query execution with log exploration
- **Tempo**: TraceQL query execution with trace analysis
- **Generic Datasources**: Query any Grafana datasource through natural language

#### Tool Categories

- **Datasource Operations**: Query, list, test connectivity, health checks
- **Dashboard Management**: Create, update, delete, search, star, snapshot
- **Alert Management**: Configure alerts, silences, notification channels, contact points
- **Query Execution**: Run queries with automatic visualization
- **Resource Discovery**: Search and explore Grafana resources
- **Panel Operations**: Manage dashboard panels and visualizations
- **Folder Management**: Organize dashboards with folder operations
- **User Management**: Query user information and permissions

### Technical Details

#### Frontend Stack

- React 18.2.0 with TypeScript 5.5.4
- Grafana UI Components (@grafana/ui, @grafana/data, @grafana/scenes)
- Tailwind CSS 4.1.12 for styling
- RxJS 7.8.2 for reactive state management
- Model Context Protocol SDK (@modelcontextprotocol/sdk)

#### Backend Stack

- Go 1.23+ with Grafana Plugin SDK
- MCP Go SDK for server integration
- Multi-transport proxy server
- Health monitoring and connection management

#### Build & CI/CD

- Webpack 5 for frontend bundling
- Mage for Go build automation
- Multi-platform builds (Linux amd64/arm64, macOS amd64/arm64, Windows amd64)
- GitHub Actions CI/CD pipeline
- Automated testing and validation
- Plugin signing support

#### Supported Grafana Versions

- Minimum: Grafana 12.1.1
- Tested: Grafana 12.x and Enterprise editions

### Dependencies

#### Plugin Dependencies

- grafana-llm-app: Required for LLM provider integration

#### Key Libraries

- @grafana/\* packages: Core Grafana integration
- @modelcontextprotocol/sdk: MCP client functionality
- js-tiktoken: Token counting for LLM context management
- streamdown: Markdown streaming utilities

### Notes

- This is the initial community release
- Requires LLM API key configuration (OpenAI, Anthropic, or compatible provider)
- MCP server configuration required for full functionality
- MIT License

[0.1.0]: https://github.com/Consensys/ask-o11y-plugin/releases/tag/v0.1.0
