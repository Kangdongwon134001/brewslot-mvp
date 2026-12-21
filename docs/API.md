# 운영 API 안내

모든 요청은 JSON을 사용합니다. 운영 주소는 예를 들어 `https://api.example.com`입니다. 로그인 후 받은 세션 토큰을 `Authorization: Bearer <token>` 헤더로 전송합니다. 세션은 12시간 동안 유효합니다. 토큰은 로그나 공개 저장소에 남기지 마세요.

## 계정과 일정

| 경로 | 용도 |
| --- | --- |
| `POST /api/auth/register` | `email`, `password`, `name`, `role`과 `orgName`을 전달합니다. `role`은 `owner`, `supplier`, `staff`입니다. 직원은 `orgName` 대신 `inviteCode`를 전달합니다. |
| `POST /api/auth/login` | 이메일과 비밀번호로 로그인합니다. |
| `GET /api/state` | 계정과 연결된 매장, 품목, 일정, 자원 정보를 조회합니다. |
| `POST /api/invites` | 매장 관리자가 `kind`에 `supplier` 또는 `staff`를 넣어 초대 코드를 만듭니다. |
| `POST /api/connect` | 납품업체가 `code`로 매장에 연결합니다. |
| `POST /api/deliveries` | 납품 제안을 등록합니다. 매장과 업체 권한에 따라 연결 대상을 확인합니다. |
| `POST /api/deliveries/{id}/respond` | `revision`과 `action`의 `accept` 또는 `reject`를 전달합니다. |
| `POST /api/deliveries/{id}/propose` | `revision`, `date`, 분 단위 `start`, `reason`으로 변경을 제안합니다. 후속 일정 경고 수를 반환합니다. |
| `POST /api/deliveries/{id}/comment` | `text`로 해당 일정에 댓글을 남깁니다. 연결된 매장과 업체만 접근할 수 있습니다. |
| `POST /api/deliveries/bulk-propose` | `items`의 `id`, `revision`과 이동할 `days`, `reason`으로 일괄 변경을 제안합니다. 한 건이라도 검증에 실패하면 전체를 취소합니다. |
| `POST /api/settings` | 매장 설정과 `closedWeekdays`(일요일 0), `closedDates`(YYYY-MM-DD)를 저장합니다. |
| `POST /api/plan` | 매장에서 날짜 `date`의 자동 배치안을 조회합니다. |
| `POST /api/plan/apply` | 조회한 `changes`를 변경 제안으로 등록합니다. |
| `POST /api/import` | 매장에서 `rows` 1~40개를 한 번에 등록합니다. 오류가 있으면 전체를 취소합니다. |

시간 값은 서울 기준 하루 0시부터의 분입니다. `2026-12-23`의 09:00은 `540`입니다. 화면이 표시하는 날짜는 서울 시간대로 계산합니다. `revision`이 오래되었으면 새 상태를 조회한 뒤 다시 시도하세요.

납품 등록과 수정의 `quantity`는 매장에서 정한 포장 단위의 개수입니다. 생략하면 1개로 처리하며 운영 현황은 이 수량을 합산합니다.

등록·변경 응답의 `calendarWarnings`는 주말, 공휴일 또는 공휴일 자료가 없는 연도를 안내합니다. 실제 배정 허용 여부는 매장의 휴무 설정을 기준으로 서버에서 검사합니다. 공휴일 참고 자료의 범위와 갱신 방법은 README를 참고하세요.

## 납품업체 시스템 연동

납품업체 계정으로 로그인한 뒤 시스템 연동에서 키를 생성합니다. 이 키는 서버 간 호출에만 사용합니다. 표시된 키는 다시 조회할 수 없으며 화면에서 폐기할 수 있습니다.

`GET /api/integration/deliveries`는 해당 업체의 납품 요청을 조회합니다. `POST /api/integration/deliveries`는 연결된 매장에 제안을 등록합니다. 동일한 매장·업체·`externalId` 조합의 재전송은 기존 ID를 반환합니다. `storeId`와 `categoryId`는 연결 후 `/api/state`의 `stores`에서 확인합니다.

```json
{
  "externalId": "ERP-20261223-001",
  "storeId": "연결된-매장-ID",
  "categoryId": "매장-품목유형-ID",
  "item": "원두 2상자",
  "date": "2026-12-23",
  "windowStart": 540,
  "windowEnd": 630,
  "start": 550,
  "duration": 20,
  "quantity": 2,
  "amount": 100000,
  "notes": "후문 수령"
}
```

위 값은 호출 형식을 보여 주는 예시입니다. 실제 업체 시스템을 연결하려면 상대 업체의 필드 매핑, 키 보관, 재시도 정책과 운영 승인이 필요합니다. 운영 서버는 `ALLOWED_ORIGINS`에 등록된 웹 출처만 허용합니다.
