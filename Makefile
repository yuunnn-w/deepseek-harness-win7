# deepseek-harness-win7 — stable verb entry points; implementations live in tools/.
# Network steps honour PROXY=... (example: make sync PROXY=http://127.0.0.1:7890).
SHELL := /bin/sh
PROXY ?=
REF ?=
TC_NODE := $(CURDIR)/.cache/toolchain/node-v24.22.3/node.exe
NODE := $(shell if [ -x "$(TC_NODE)" ]; then echo "$(TC_NODE)"; else command -v node; fi)
CLI := $(NODE) tools/cli.mjs

ifneq ($(PROXY),)
export https_proxy = $(PROXY)
export http_proxy = $(PROXY)
export HTTPS_PROXY = $(PROXY)
export HTTP_PROXY = $(PROXY)
export NODE_USE_ENV_PROXY = 1
endif

VERSION ?= 0.1.0

.DEFAULT_GOAL := help

help:
	@echo "make doctor           检查构建主机工具与缓存"
	@echo "make toolchain        准备隔离构建工具链（Node 24.22.3 + pnpm 11.28.5 + pwsh 7.2.24）"
	@echo "make vendor           下载并 sha256 校验第三方兼容工件与导出表"
	@echo "make sync             按 upstream.json 抓取 pin 到 .cache/upstream.git"
	@echo "make work             生成一次性工作树 work/ = pin + overlay + series"
	@echo "make check            补丁契约 + overlay 规则 + 顺序 series 应用 + API 表 + Win7 面审计"
	@echo "make reroll           用 work/ 的提交回写 patches/"
	@echo "make bump-next        试最新上游 tag（加 APPLY=1 落地并 reroll）"
	@echo "make audit            Win7 风险面扫描并与 baseline 对比"
	@echo "make kit              编译内置 Win7 兼容层 win7fixups.dll 与前转件"
	@echo "make kit-smoke        双模式运行兼容层语义冒烟测试"
	@echo "make build-dist       跑 config/build.json 的 dist 配方（含打包与门禁）"
	@echo "make package-check    读打包后的 app.asar 与内置运行时断言发布内容"
	@echo "make package-install-check 静默安装一次，对装出来的目录树再断言并卸载"
	@echo "make gate DIR=…       YY.Depends.Analyzer 扫描目录内 PE"
	@echo "make win7-graph DIR=… ENTRY=… 沿 Win7 加载链解析导入"
	@echo "make win7-runcheck DIR=… 在构建主机启动被改写的镜像"
	@echo "make win7-hostprobe   通过 SSH 在真机 Win7 跑验证（支持隔离 PATH）"
	@echo "make release-notes    按 VERSION=…（默认 0.1.0）生成发布说明与 release-meta.json"
	@echo "make release-upload   上传本机已验证安装包到 GitHub Release 并核对服务端 sha256 digest（支持 PROXY=…）"
	@echo "make test             运行维护工具自身 node --test 测试"
	@echo "make clean            删除生成物（保留 .cache/toolchain 与 upstream.git）"

doctor:
	$(CLI) doctor

toolchain:
	$(CLI) toolchain prepare

vendor:
	$(CLI) vendor fetch --no-clean

sync:
	$(CLI) upstream sync

work: sync
	$(CLI) work prepare

clean-work:
	rm -rf work .cache/verify-work

patch-lint:
	$(CLI) patch lint

patch-verify:
	$(CLI) patch verify --fetch=false

check:
	$(CLI) check

reroll:
	$(CLI) patch reroll

overlay-check:
	$(CLI) overlay check

audit:
	$(CLI) audit --win7

audit-baseline:
	$(CLI) audit --win7 --update-baseline

bump:
	$(CLI) upstream bump --ref "$(REF)" $(if $(filter 1,$(APPLY)),--apply)

bump-next:
	$(CLI) upstream bump --next $(if $(filter 1,$(APPLY)),--apply)

kit:
	$(CLI) kit build

kit-smoke:
	$(CLI) kit smoke

build-install:
	$(CLI) build install

build-app:
	$(CLI) build app

build-dist:
	$(CLI) build dist

package-check:
	$(CLI) package check $(if $(DIR),--dir "$(DIR)",)

package-install-check:
	$(CLI) package install-check

gate:
	$(CLI) win7 depends --dir "$(DIR)"

win7-imports:
	$(CLI) win7 imports --dir "$(DIR)" $(if $(REPORT_ONLY),--report-only)

win7-symbols:
	$(CLI) win7 symbols

win7-graph:
	$(CLI) win7 graph --root "$(DIR)" --entry "$(ENTRY)" $(if $(ENTRY2),--entry "$(ENTRY2)")

win7-runcheck:
	$(CLI) win7 runcheck --dir "$(DIR)"

win7-hostprobe:
	$(CLI) win7 hostprobe $(if $(STEP),--step $(STEP),)

release-notes:
	$(CLI) release prepare --version "$(VERSION)"

release-upload:
	$(CLI) release upload --version "$(VERSION)" $(if $(FILE),--file "$(FILE)",)

release-prune:
	$(CLI) release prune --keep=2

test:
	$(NODE) --test "tests/**/*.test.mjs"

clean:
	rm -rf work dist .cache/verify-work .cache/bump-series-check .cache/check-series compat/out

.PHONY: help doctor toolchain vendor sync work clean-work patch-lint patch-verify check reroll overlay-check audit audit-baseline bump bump-next kit kit-smoke build-install build-app build-dist package-check package-install-check gate win7-imports win7-symbols win7-graph win7-runcheck win7-hostprobe release-notes release-upload release-prune test clean
