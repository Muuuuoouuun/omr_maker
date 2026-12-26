# 과목별 풀이 필기 평가 자료

수학·국어·영어 문항과 펜 궤적을 직접 만든 합성 자료입니다. 실제 학생 정보나 수능 원문을 포함하지 않습니다. 저장소 최상위 경로에서 다음과 같이 검사합니다.

```sh
npx --no-install vitest run scripts/ink-diagnosis-fixtures
node scripts/evaluate-ink-diagnosis.mjs --images --seed=741
node scripts/evaluate-ink-diagnosis.mjs --holdout --images --seed=3295
node scripts/evaluate-ink-diagnosis.mjs --languages --images --seed=741
node scripts/evaluate-ink-diagnosis.mjs --languages --holdout --images --seed=3295
node scripts/evaluate-ink-diagnosis.mjs --retake --images --seed=8704
node scripts/evaluate-ink-diagnosis.mjs --retake --languages --images --seed=8704
node scripts/evaluate-ink-diagnosis.mjs --paired --images --seed=1039
node scripts/evaluate-ink-diagnosis.mjs --compare --images --seed=1039
node scripts/evaluate-ink-diagnosis.mjs --stance --images --seed=24203
node scripts/evaluate-ink-diagnosis.mjs --stance --images --seed=8015
```

기본 실행은 외부 모델을 호출하지 않습니다. 첫 명령은 체크포인트 저장과 필기 분리를 검사합니다. 이후 명령은 수학 기본 자료, 별도 평가 자료, 국어·영어 자료의 이미지 생성 과정을 차례로 확인합니다. `--images`를 쓰면 문제도 PDF로 만들어 문항 영역만 잘라 봅니다.

| 자료 | 풀이 오류 | 필기와 제출값 불일치 | 판단 보류 |
|---|---:|---:|---:|
| 수학 기본 24문항 | 16 | 2 | 6 |
| 수학 별도 평가 10문항 | 6 | 2 | 2 |
| 국어 8문항 | 4 | 2 | 2 |
| 영어 8문항 | 5 | 1 | 2 |
| 국어·영어 별도 평가 12문항 | 6 | 2 | 4 |

- 기본 자료에는 지운 풀이, 다른 단의 필기, 형광펜, 미완성 계산을 포함했습니다. 별도 평가 자료는 다른 문항에 기울어진 필기, 나란히 쓴 계산, 취소선, 여백의 답안 등을 적용했습니다.
- 국어와 영어는 지문과 선택지를 함께 제시합니다. 한글 자모와 알파벳 필기에는 부정·대조, 근거 없는 추론, 어휘와 문법을 잘못 해석한 사례를 담았습니다. 밑줄만 그은 경우와 해석 근거가 부족한 경우에는 오류를 단정하지 않습니다.
- 같은 시드는 같은 궤적과 시각을 재현합니다. 시드를 바꾸면 필압, 기울기, 간격 등이 달라집니다. 문항과 풀이 내용은 그대로이므로 여러 시드를 독립된 문항 수로 합산하면 안 됩니다.
- `expected.line`은 처음으로 잘못된 계산이나 해석이 드러나는 줄입니다. `expected.strokeNumbers`는 그 줄의 원본 페이지 획 번호입니다. 두 번호 모두 1부터 시작합니다. 필기와 제출값이 다르면 최종 답이 적힌 줄을 비교하고, 근거가 부족하면 오류 위치를 지정하지 않습니다.
- 모델 요청에는 문항, 필기 이미지, 채점값, 과목, 응시 구분, 단계 번호를 사용합니다. 파일명, 문항 식별자, 정답 해설과 `expected`는 평가에만 씁니다. 별도 평가 자료의 결과를 참고해 모델을 수정한 뒤에는 새로운 미공개 문항으로 재검증해야 합니다.

줄이나 획을 정확히 찾은 비율만으로 해설의 정확성, 실제 필체 판독률, 학습 효과를 판단할 수 없습니다.

## 두 응시 비교

위 표에 있는 62개 기본·별도 평가 문항 중 일부로 두 번째 필기를 만들었습니다.

- `--retake`는 같은 풀이를 재시험으로 표시해 검사합니다.
- `--paired`는 다른 풀이를 쓴 재시험 24건에서 이번 필기만 제공합니다.
- `--compare`는 같은 24건에 본시험 필기를 추가합니다. 18건에서 본시험과 재시험의 해당 획, 반복·다른 실수·수정 여부를 함께 검사합니다. 나머지 6건에서는 근거 없는 연결을 하지 않아야 합니다.
- `--ink-only`는 문제를 빼고 처리합니다. `--cases=문항ID,문항ID`로 개별 사례만 실행할 수 있습니다.

## 선지와 해석 구별

`--stance`는 별도로 만든 국어 3문항과 영어 3문항에 각각 필기 세 가지를 적용합니다. 같은 문항의 정답과 제출값은 같고, 첫 부분의 필기까지 동일합니다. 선지를 옮겨 쓴 경우는 보류하고, 잘못된 내용을 사실로 해석한 경우는 해석한 줄을 짚습니다. 근거를 들어 틀린 선지를 반박하면 그 근거를 확인합니다. 부정 발문도 포함합니다.

`--images`와 함께 실행하면 인쇄된 선택지의 글자와 필기 판독 결과를 로컬에서 비교합니다. `printedChoiceDetected`는 선택지 문구를 글자층에서 찾았는지, `withheldCopy`는 인쇄 문구와 일치해 판정을 보류했는지 나타냅니다. 두 시드에서 같은 18개 상황을 비교하며, 다른 필체를 새 문항으로 세지 않습니다.

`--live`와 서버 환경 변수 `ANTHROPIC_API_KEY`를 함께 지정하면 합성 자료로 유료 요청을 보냅니다. 기본 모델은 `claude-opus-5-5`이고 `OMR_INK_MODEL`로 변경합니다. 실제 시험 기능과 같은 입력 방식을 시험하려면 `--images`를 붙입니다. 생략하면 합성 문제를 텍스트로 제공합니다. `--out=/절대/경로`에 실행별로 새 폴더를 지정하면 이미지와 결과 JSON이 남습니다. 저장소 밖에 보관하세요.

오류가 없는 실행도 예상 판정과 다를 수 있습니다. 결과의 `exact`, `exactLinks`, `exactNoLinkControls`, `unsafeLinks`를 함께 확인하세요. `responseMs`는 자료를 준비한 뒤 모델을 호출하고 응답을 검사하는 데 걸린 시간입니다. 브라우저와 DB, PDF를 준비하는 시간을 포함하지 않습니다.

수능 PDF와 통합 검사 절차는 [풀이 렌즈 운영 안내](../../docs/ink-diagnosis.md)에 있습니다.
