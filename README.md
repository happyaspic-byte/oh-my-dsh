# Oh My DSH (OMD)

**0.1.0-alpha.7 · DSH 0.2.2-rc.5**

Oh My Hermes의 작업 카테고리·DAG·증거 기반 상태 관리에서 영감을 받은 DeepSeek Harness 네이티브 오케스트레이션 플러그인입니다. 기존 DSH 설정, 모델 공급자, 기본 프리셋을 변경하지 않고 독립된 프리셋을 등록하는 것을 목표로 합니다.

> 격리된 DSH Web에서 고정 응답 모델로 위임 경로를 검증했습니다. 온도 변환 예제에서는 REA로 원본 EXE를 조사하고 Worker가 소스를 수정한 후 Mono에서 재빌드한 EXE를 검사했습니다. 같은 입력을 사용한 독립 검사 8개 중 통과 건수가 2개에서 8개로 늘었습니다. Qwen4·DeepSeek 4.1 Flash 실모델 성능과 NanmiCoder AgentTeams 대비 결과는 아직 미측정입니다.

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

Node.js **24.9.0 이상**과 DSH **0.2.2-rc.5**를 사용합니다. 기존 Web 작업을 마치고 터미널에서 `Ctrl+C`로 DSH Web을 종료하세요. 이미 저장소를 받은 경우 해당 폴더에서 업데이트하고 설치합니다.

```bash
cd ~/Downloads/oh-my-dsh &&
git switch main &&
git pull --ff-only origin main &&
omd_tgz=$(npm pack --silent) &&
dsh plugin --profile web add "$PWD/$omd_tgz" &&
dsh web
```

새로 열린 Web에서 **New Session**을 누르고 입력창 위의 프리셋 메뉴에서 **Oh My DSH (Alpha)**를 선택하세요. 기존 OPS 세션은 OPS 프리셋으로 계속 동작합니다. `OMD · Research lane`과 `OMD · Worker lane`은 부모가 위임할 때 쓰는 프리셋입니다.

메뉴에 OMD가 없으면 **Settings → Agent presets**에서 등록 여부와 오류를 확인하세요. 터미널에서 `dsh --profile web --dump-config | grep -F omd-native-presets`를 실행하면 이 CLI 프로필에 번들이 포함됐는지 확인할 수 있습니다. Web은 방금 시작한 터미널에 표시된 주소로 접속하세요.

`EADDRINUSE 127.0.0.1:3080`은 해당 포트를 이미 사용 중이라는 뜻입니다. 기존 DSH 터미널에서 `Ctrl+C`로 종료하고 `dsh web`을 다시 실행하세요. 기존 서버를 유지하려면 `dsh web --port 0`으로 빈 포트에 띄우고 새로 출력된 주소를 여세요.

### 명령어와 작업 그래프

다음 명령은 **Oh My DSH (Alpha)** 부모 세션의 채팅 입력창에서 사용합니다.

| 입력 | 동작 |
|---|---|
| `/dag-ulw <작업>` | 현재 세션의 모델·작업공간·권한으로 그래프 작업을 요청합니다. |
| `/dag-status` | 요청이 대기 중인지, 그래프를 만들었는지, 몇 개의 작업이 결과를 반환했는지 확인합니다. 추가 모델 호출이 없습니다. |

```text
/dag-ulw 현재 프로젝트에서 입력을 검증하는 코드와 관련 테스트를 각각 조사해. 두 조사 결과를 모아 빠진 경계값을 알려줘. 파일은 수정하지 마.
```

첫 요청을 보낸 뒤 대화 상단의 **OMD Graph**(한국어 UI에서는 **OMD 그래프**) 탭을 여세요. 요청을 접수하면 대기 상태가 먼저 표시됩니다. 부모 모델이 그래프를 만들기 전에 오류로 멈추면 이 화면과 `/dag-status`에서 실패를 확인할 수 있습니다. DSH가 오류 코드를 제공하면 함께 표시합니다. 노드는 실제 계획이 저장된 뒤 나타나며, 화살표는 선행 작업에서 후속 작업으로 이어집니다. 노드를 선택하면 작업 내용, 모델 배정, 실행 결과가 표시됩니다. 검증 작업에서는 실행한 명령과 종료 코드도 확인할 수 있습니다. 파일을 수정한 뒤에는 **작업 트리 검사**를 눌러 이전 검증 결과가 여전히 유효한지 확인하세요.

요청이 대기 중이면 같은 명령을 다시 보낼 필요가 없습니다. 그래프 생성 전에 실패한 경우에는 같은 세션에서 다시 요청할 수 있습니다. 미완료 그래프가 있으면 일반 채팅으로 이어가거나, 독립된 작업을 새 세션에서 시작하세요.

![두 조사 작업이 수정 단계로 합쳐지고 회귀 테스트가 종료 코드 0으로 끝난 DSH Web 화면](docs/omd-graph.png)

### EXE 분석에서 회귀 테스트까지

대상 EXE와 대응 소스가 있는 작업공간에서 아래 프롬프트를 사용하세요. 알고 있는 증상이나 기대 출력이 있으면 마지막에 덧붙이세요.

```text
/dag-ulw 이 EXE의 기능 오류를 확인해줘. forensics가 omd_pe_info로 원본의 SHA-256과 PE 정보를 기록하고 대응 소스를 찾아줘. 문서나 기존 테스트에서 기대 동작을 확인한 뒤 수정 전 실패를 재현해. deep은 원본 EXE를 보존하고 필요한 소스만 수정해. test는 같은 입력으로 회귀 테스트를 실행해. 최종 검증 노드에 실제 command와 cwd를 지정하고, 실행 결과와 수정 전후 출력을 보여줘. Windows용 EXE를 실행할 환경이 없으면 소스 테스트와 EXE 실행 결과를 구분해줘.
```

Research의 `omd_pe_info`는 64 MiB까지 파일 크기와 SHA-256을 읽고, PE 형식·대상 아키텍처·서브시스템을 확인합니다. 함수 분석과 디컴파일에는 해당 세션에서 사용할 수 있는 REA 도구가 필요합니다.

## 모델 설정

1. **Plugins → Official → Subagent → Model selection**에서 사용할 모델 두 개를 허용하고 **Save**를 누르세요. 같은 이름이 여러 공급자에 있으면 실제 사용할 provider/model 쌍을 선택합니다.
2. **Settings → Oh My DSH**에서 분석용 모델로 Qwen4, 코딩용 모델로 DeepSeek 4.1 Flash를 고릅니다. 필요한 작업만 개별 변경한 뒤 **Save**를 누르세요. **Plugins → Installed**의 OMD 상세 화면에서도 같은 설정을 편집할 수 있습니다.
3. 새 OMD 세션에서 그래프를 시작하세요. 메인 세션 모델은 DSH의 모델 선택기에서 따로 고릅니다. 기본 동시 실행은 그래프당 2개이며, 작업 시도 한도는 2회입니다.

| 작업 | 추천 배정 |
|---|---|
| 코드 탐색(`explore`), 자료 조사(`research`), REA 분석(`forensics`), 리뷰(`review`), 테스트(`test`) | Qwen4 |
| 설계(`architect`), 코드 수정(`deep`) | DeepSeek 4.1 Flash |
| 그 밖의 작업 | 부모 세션 모델 상속 |

파일로 관리할 때는 [REA·코딩 예제](examples/config-rea-coding.json)의 **`YOUR_QWEN4_MODEL_ID`와 `YOUR_DEEPSEEK_FLASH_MODEL_ID` 두 곳**만 실제 ID로 바꾸세요. 경로는 기본 `~/.dsh/oh-my-dsh/config.json`, `DSH_HOME`을 지정한 경우 `$DSH_HOME/oh-my-dsh/config.json`입니다. 설정 화면도 같은 파일을 쓰므로 이미 화면에서 저장했다면 그대로 사용할 수 있습니다.

별칭으로 지정한 모델 ID는 새 그래프를 시작할 때 해당 세션에 허용된 provider/model 목록에서 찾습니다. 두 공급자가 같은 ID를 허용한 경우에는 OMD 설정 화면에서 원하는 provider/model을 직접 지정하세요. 기존 그래프는 생성 시점의 설정을 사용합니다. 모델 변경 권한을 켜기 전에 시작한 세션은 새로 여세요.

[공급자가 다른 설정](examples/config-two-providers.json) · [공유 게이트웨이에서 모델별 실행 한도를 두는 설정](examples/config-shared-gateway.json)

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
