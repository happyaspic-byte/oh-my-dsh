# Oh My DSH (OMD)

**0.1.0-alpha.3 개발 후보 · DSH 0.2.2-rc.5**

Oh My Hermes의 작업 카테고리·DAG·증거 기반 상태 관리에서 영감을 받은 DeepSeek Harness 네이티브 오케스트레이션 플러그인입니다. 기존 DSH 설정, 모델 공급자, 기본 프리셋을 변경하지 않고 독립된 프리셋을 등록하는 것을 목표로 합니다.

> 테스트는 격리된 DSH Web 프로필에서 Research가 파일의 임의 값을 읽고 부모에게 반환하는 과정과 Worker가 실행한 검증 명령의 결과를 확인합니다. Qwen4·DeepSeek 4.1 Flash 실모델 성능과 NanmiCoder AgentTeams 대비 결과는 아직 미측정입니다.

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
dsh plugin --profile web add "$PWD/happyaspic-byte-oh-my-dsh-0.1.0-alpha.3.tgz"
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

Qwen4와 DeepSeek 4.1 Flash를 이미 DSH에서 쓰고 있다면 설정 파일 없이도 현재 세션에서 선택한 모델을 상속합니다. 작업별로 나누고 싶을 때만 메인 프리셋의 `list_subagent_models`에서 허용된 provider/model ID를 확인해 예제에 넣으세요. 같은 게이트웨이를 쓰면 [공유 공급자 설정 예제](examples/config-shared-gateway.json)의 세 ID를 실제 등록값으로 바꾸세요. 예제는 전체 2개, 공급자 2개, Qwen4 1개로 설정합니다. 부모에서 상속한 Qwen4가 실행 중이면 명시적으로 지정한 두 번째 Qwen4는 기다리고, 여유가 있는 Flash 작업은 시작할 수 있습니다. 이 한도는 그래프 하나에 적용됩니다.

## 현재 범위와 보안

- 작업 그래프의 write scope는 **스케줄러 선언 범위**이지 파일 접근 제어가 아닙니다. macOS 대소문자 차이를 보수적으로 처리하지만 symlink/외부 경로/선언 위반까지 차단하지 못합니다. 실제 DSH sandbox와 사용자 승인이 권한을 결정합니다.
- 전역 MCP는 child preset에도 노출될 수 있습니다. Research의 읽기 지향 프롬프트와 일부 네이티브 도구 제한은 보안 샌드박스가 아닙니다. 민감한 시스템의 실제 작업에는 workspace-write/read-only 권한, 격리된 테스트 환경을 사용하세요.
- 새 그래프에서 `claim`은 배정한 작업마다 `dispatchName`을 반환합니다. 부모가 이 이름으로 위임하면 OMD가 DSH의 시작·종료 이벤트에서 자식 세션과 실행 ID를 기록합니다. 정상 종료 결과는 `reported`입니다. alpha.2에서 배정한 작업은 기존 `attach`·`report` 방식으로 마무리할 수 있습니다.
- 테스트로 합격을 판정할 작업에는 `"kind":"verify","verify":{"command":"npm test","cwd":"."}`를 계획에 넣으세요. 모든 작업이 끝나고 모든 검증 명령의 실제 종료 코드가 0이며 검사한 Git 작업 트리가 현재와 일치할 때 `status.verified`가 참이 됩니다. 자식이 성공이라고 답해도 명령이 실패하면 검증 실패로 기록합니다. 검증 뒤 코드가 바뀌면 다시 검증해야 합니다. [작업 그래프 예제](examples/graph.json)
- 세션별 기록에는 작업 설명과 결과가 저장됩니다. 같은 프로필과 세션은 한 DSH 호스트에서 실행하세요. 재시작 후 일치하는 실행을 확인할 수 없는 예약은 보존됩니다.
- NanmiCoder AgentTeams와 비교할 때는 [18회 비교 실험 안내](benchmarks/README.md)의 같은 입력·외부 판정 기준을 사용합니다.

## 제거 / rollback

실행 중인 child 작업을 정상 종료한 뒤:

```bash
dsh plugin --profile web remove @happyaspic-byte/oh-my-dsh
# DSH 재시작, 기존 OPS (PTC) 또는 Standard 프리셋 선택
```

사용자 데이터 디렉터리는 자동 삭제하지 않습니다. 필요하면 백업 후 사용자가 제거할 수 있습니다.

## 개발 (소스 체크아웃)

`npm test` (외부 패키지 없이 Node 내장 test runner), `npm run check`, `npm run doctor`, `npm pack --dry-run`. [설계/검증 계획](docs/ARCHITECTURE.md) · [OMH와 DSH Slim 참고 출처](NOTICE.md) · [MIT](LICENSE).

`npm run test:dsh`는 Bash, npm, pnpm이 있는 환경에서 실행합니다. 임시 디렉터리에 대상 DSH와 패키지를 설치한 뒤 Web 프로필을 기동해 프리셋·도구 등록, 읽기 위임과 검증을 검사합니다. 기본 테스트는 로컬 테스트용 모델 응답을 사용합니다.

Independent, unofficial alpha; inspired by Oh My Hermes and Oh My DSH Slim. It offers a native DSH preset and a deterministic DAG ledger; execution remains with DSH's existing subagent tools and policies. No API keys, user data, or upstream runtime are included.
