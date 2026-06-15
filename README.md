# 거짓말 다리 Online

친구들과 방 코드로 접속해 즐기는 Ciao Ciao 스타일의 비공식 팬메이드 웹게임입니다.

- 2~5인
- 1인당 말 7개
- 다리 9칸
- 점수칸 1~10
- 주사위: 1, 2, 3, 4, X, X
- 누군가 자기 말 3개를 골인시키면 즉시 승리
- 아무도 3개 골인이 어려워지면 점수합으로 승리

> 개인/비상업 친구용 프로토타입입니다. 공개·상업 배포 시 원작 게임명, 상표, 그래픽, 룰 표현을 그대로 사용하는 것은 피하세요.

---

## 1. 파일 구성

```text
ciao-ciao-online/
├─ index.html
├─ style.css
├─ app.js
├─ firebase-config.js
├─ firebase-config.example.js
├─ database.rules.json
└─ README.md
```

---

## 2. Firebase 설정

### 2-1. Firebase 프로젝트 만들기

1. Firebase Console에 접속합니다.
2. 새 프로젝트를 만듭니다.
3. 앱 추가에서 **웹 앱**을 선택합니다.
4. Firebase SDK 설정값을 복사합니다.

### 2-2. `firebase-config.js` 수정

`firebase-config.js`의 `YOUR_...` 값을 Firebase Console에서 복사한 값으로 바꿉니다.

```js
export const firebaseConfig = {
  apiKey: "...",
  authDomain: "...",
  databaseURL: "...",
  projectId: "...",
  storageBucket: "...",
  messagingSenderId: "...",
  appId: "..."
};
```

Firebase 웹 API key는 브라우저에 노출되는 값입니다. 이 자체는 비밀번호가 아닙니다. 대신 아래 보안 규칙을 꼭 설정하세요.

### 2-3. Authentication 익명 로그인 켜기

1. Firebase Console > Authentication
2. Sign-in method
3. **Anonymous / 익명** 로그인 활성화

이 앱은 각 접속자를 구분하기 위해 Firebase Anonymous Auth를 사용합니다.

### 2-4. Realtime Database 만들기

1. Firebase Console > Realtime Database
2. 데이터베이스 만들기
3. 위치는 가까운 곳을 선택합니다.
4. 처음에는 잠금 모드로 시작해도 됩니다.

### 2-5. Database Rules 적용

Realtime Database > Rules에 `database.rules.json` 내용을 붙여 넣습니다.

```json
{
  "rules": {
    ".read": false,
    ".write": false,
    "rooms": {
      "$roomCode": {
        "public": {
          ".read": "auth != null",
          ".write": "auth != null"
        },
        "secret": {
          ".read": "auth != null && data.child('ownerUid').val() === auth.uid",
          ".write": "auth != null && newData.child('ownerUid').val() === auth.uid"
        }
      }
    }
  }
}
```

이 규칙은 주사위 결과를 `secret` 경로에 저장하고, 차례 플레이어만 읽게 하는 최소 규칙입니다. 다만 프론트엔드만으로 만든 친구용 게임이므로 악의적인 조작을 완전히 막는 구조는 아닙니다.

---

## 3. GitHub Pages 배포

1. GitHub에 새 저장소를 만듭니다.
2. 이 폴더의 파일을 모두 업로드합니다.
3. 저장소 Settings > Pages로 이동합니다.
4. Source를 `Deploy from a branch`로 설정합니다.
5. Branch를 `main` / `/root`로 선택합니다.
6. 배포된 URL에 접속합니다.

---

## 4. 플레이 방법

1. 한 명이 이름과 색상을 고르고 **새 방 만들기**를 누릅니다.
2. 방 코드를 친구들에게 공유합니다.
3. 친구들은 이름/색상/방 코드를 입력하고 입장합니다.
4. 방장이 **게임 시작**을 누릅니다.
5. 자기 차례에 주사위를 굴리고 숫자 1~4 중 하나를 선언합니다.
6. 다른 플레이어는 순서대로 믿거나 의심합니다.
7. 의심이 맞으면 선언자의 말이 떨어지고, 의심자가 선언 숫자만큼 전진합니다.
8. 의심이 틀리면 의심자의 말이 떨어지고, 선언자가 선언 숫자만큼 전진합니다.
9. 모두 믿으면 선언자가 선언 숫자만큼 전진합니다.
10. 골인 순서대로 1~10점 칸에 올라갑니다.
11. 누군가 자기 말 3개를 골인시키면 승리합니다.

---

## 5. 구현상 참고

- 주사위 실제 결과는 `rooms/{방코드}/secret`에 저장됩니다.
- 일반 게임 상태는 `rooms/{방코드}/public`에 저장됩니다.
- 방 코드는 4자리입니다.
- 현재 버전은 친구용 프로토타입이라 “반칙 방지”보다 “쉽게 접속해서 플레이”에 초점을 맞췄습니다.
- 완전한 반칙 방지를 하려면 Cloud Functions 같은 서버 판정 로직을 추가하는 것이 좋습니다.
