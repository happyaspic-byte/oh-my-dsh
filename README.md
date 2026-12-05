# Oh My DSH (OMD)

**0.1.0-alpha.2 · 실험용 / experimental**

Oh My Hermes의 작업 카테고리·DAG·증거 기반 상태 관리에서 영감을 받은 DeepSeek Harness 네이티브 오케스트레이션 플러그인입니다. 기존 DSH 설정, 모델 공급자, 기본 프리셋을 변경하지 않고 독립된 프리셋을 등록하는 것을 목표로 합니다.

> **검증 범위** · CI는 패키지를 DSH 0.2.2-rc.5의 새 Web 프로필에 설치하고 세 프리셋의 활성 상태를 확인합니다. 실제 모델에 읽기 작업을 위임해 결과를 받는 과정은 [후속 검증 항목](docs/ARCHITECTURE.md#acceptance-checklist)입니다.

## 구성

| 계층 | 기능 |
|---|---|
| Oh My DSH (Alpha) | 간단한 작업은 직접 처리, 복잡한 작업은 그래프 기반 위임 |
| OMD · Research lane | 탐색·문서 조사·읽기 중심 분석 |
| OMD · Worker lane | 구현·검증 담당, 자체 추가 위임 도구 없음 |
| omd_graph | 그래프 생성, ready 노드 claim, native child 연결, 결과 기록, 재시도, 상태 조회 |
| Category router | 모델/Provider/추론 강도 후보 체인, 세션 상속 기본값 |
| Ledger | 세션별 로컬 JSON 저장, 단계별 증거 및 시도 기록 |

## 설치 (CLI Web 프로필, 테스트 환경)

Node.js **24.9.0 이상**과 DeepSeek Harness **0.2.2-rc.5**가 필요합니다. 소스를 내려받은 뒤 아래 명령으로 패키지를 만드세요.

```bash
cd oh-my-dsh
npm run check
npm test
npm run doctor
npm pack
```

기존 DSH 작업을 마친 뒤 패키지 파일을 설치합니다. 설치 전 `~/.dsh/profiles/web` 설정을 백업하세요. 먼저 별도 테스트 프로필을 준비할 수 있으면 그쪽을 사용하세요.

```bash
dsh --version
dsh plugin --profile web add "$PWD/happyaspic-byte-oh-my-dsh-0.1.0-alpha.2.tgz"
dsh plugin --profile web list
# 기존 DSH 프로세스를 정상 종료한 뒤 재실행
dsh web
```

Settings → Agent presets → **Oh My DSH (Alpha)** 를 신규 세션에서 선택합니다. `OMD · Research lane`과 `OMD · Worker lane`은 위임용 프리셋입니다. 자동으로 기본 모드를 변경하지 않습니다. 초기 테스트는 기존 프로젝트의 복사본에서 수행하세요.

```text
OMD의 dag-ulw 방식으로 작업해. 현재 폴더를 읽기 전용으로 탐색하고, 독립된 리뷰 작업을 계획해. omd_graph로 상태를 관리하고 파일은 수정하지 마. 실제 실행 결과와 미확인 항목을 분리해.
```

Trajectory/Fleet에서 `omd_graph`, `omd_research`, `omd_worker` 도구와 실제 native child settlement를 확인하세요. 단순 질문에는 그래프를 만들 필요가 없습니다.

## 모델 설정

기본값은 모든 카테고리가 메인 세션 모델을 상속하고 최대 병렬 작업 2개, 최대 시도 2회입니다. `DSH_HOME`이 지정되면 해당 경로, 아니면 `~/.dsh` 아래 `oh-my-dsh/config.json`을 사용합니다.

```bash
mkdir -p "${DSH_HOME:-$HOME/.dsh}/oh-my-dsh"
cp -n examples/config.json "${DSH_HOME:-$HOME/.dsh}/oh-my-dsh/config.json"
```

`examples/config-two-providers.json`을 참고하여 DSH에 실제 등록된 provider/model ID와 지원되는 effort를 입력하세요. API 키는 이 파일에 넣지 마세요. 로컬 모델 provider는 `providerLimits`에서 1로 제한하는 것을 권장합니다. 새 그래프 생성 시 모델 체인/예산을 스냅샷합니다. 그래프는 모델을 직접 호출하지 않으며, native subagent의 모델 선택 및 허용 정책이 최종 권한을 갖습니다. Provider 오류로 보고된 노드는 명시적 `retry`에서 다음 후보를 선택합니다. 사용자가 설정하지 않은 모델로 자동 변경하지 않습니다.

Qwen4와 DeepSeek 4.1 Flash를 이미 DSH에서 쓰고 있다면 설정 파일 없이도 현재 세션에서 선택한 모델을 상속합니다. 작업별로 나누고 싶을 때만 메인 프리셋의 `list_subagent_models`에서 허용된 provider/model ID를 확인해 예제에 넣으세요. 두 모델이 같은 공급자에 등록돼 있으면 같은 provider ID를 씁니다.

## 현재 범위와 보안

- 작업 그래프의 write scope는 **스케줄러 선언 범위**이지 파일 접근 제어가 아닙니다. macOS 대소문자 차이를 보수적으로 처리하지만 symlink/외부 경로/선언 위반까지 차단하지 못합니다. 실제 DSH sandbox와 사용자 승인이 권한을 결정합니다.
- 전역 MCP는 child preset에도 노출될 수 있습니다. Research의 읽기 지향 프롬프트와 일부 네이티브 도구 제한은 보안 샌드박스가 아닙니다. 민감한 시스템의 실제 작업에는 workspace-write/read-only 권한, 격리된 테스트 환경을 사용하세요.
- `reported`는 에이전트가 native settlement를 확인했다고 **보고한** 상태입니다. 이 alpha는 DSH 실행 이벤트를 독립 검증하지 않습니다. `verified`를 주장하지 않으며 실제 테스트 결과를 별도로 확인해야 합니다. `claim`/`attach`/`report`는 메인 에이전트가 native 도구와 함께 호출합니다. 스케줄러가 자체적으로 모델/쉘을 실행하거나 프로세스를 종료하지 않습니다.
- 세션별 파일을 보존합니다. 호스트 재시작 후 상태를 읽을 수 있지만 native child 자동 복구/재연결은 구현되지 않았습니다. running 노드의 실제 자식 종료를 확인하고 정리하세요. 같은 프로필/세션에 여러 호스트를 동시에 실행하지 마세요. 로컬 그래프에는 작업 설명과 증거가 저장되므로 비밀값을 기록하지 마세요.
- DSH Ops, Billion Context, Mnemon 및 REA와의 연동을 자동으로 가정하지 않습니다. 기존 플러그인을 수정하지 않으며 실제 공존/성능 테스트가 필요합니다. Council, GUI 설정, 자동 작업 분류기, 강제 write-scope 격리, 실제 native evidence 수집, 자동 child dispatch는 후속 단계입니다.

## 제거 / rollback

실행 중인 child 작업을 정상 종료한 뒤:

```bash
dsh plugin --profile web remove @happyaspic-byte/oh-my-dsh
# DSH 재시작, 기존 OPS (PTC) 또는 Standard 프리셋 선택
```

사용자 데이터 디렉터리는 자동 삭제하지 않습니다. 필요하면 백업 후 사용자가 제거할 수 있습니다.

## 개발 (소스 체크아웃)

`npm test` (외부 패키지 없이 Node 내장 test runner), `npm run check`, `npm run doctor`, `npm pack --dry-run`. [설계/검증 계획](docs/ARCHITECTURE.md) · [OMH와 DSH Slim 참고 출처](NOTICE.md) · [MIT](LICENSE).

`npm run test:dsh`는 Bash, npm, pnpm이 있는 환경에서 실행합니다. 임시 디렉터리에 대상 DSH와 패키지를 설치한 뒤 Web 프로필을 기동해 세 프리셋과 메인 프리셋의 도구 4개를 검사합니다. 모델 API 키는 필요하지 않습니다.

Independent, unofficial alpha; inspired by Oh My Hermes and Oh My DSH Slim. It offers a native DSH preset and a deterministic DAG ledger; execution remains with DSH's existing subagent tools and policies. No API keys, user data, or upstream runtime are included.
