// Firebase 웹 설정. 공개해도 되는 식별자다 (apiKey는 비밀번호가 아니라 "어느 프로젝트인지" 알려 주는 값).
// 실제 보호는 database.rules.json 의 보안 규칙과 문파장 로그인이 한다.
export const firebaseConfig = {
  apiKey: 'AIzaSyAXaGfjkCpkthJWGljG1rNQF1nTrNVHFDs',
  authDomain: 'munparun.firebaseapp.com',
  databaseURL: 'https://munparun-default-rtdb.asia-southeast1.firebasedatabase.app',
  projectId: 'munparun',
  storageBucket: 'munparun.firebasestorage.app',
  messagingSenderId: '685370021114',
  appId: '1:685370021114:web:fa4f7e9bb18df4d70e2543',
};

// 문파장 계정 (실제 메일 아님). 비밀번호 = 'munparun-' + 문파장 코드.
export const LEADER_EMAIL = 'munjang@example.com';
export const LEADER_UID = 'hv2X0rGpMNNrhawv2tm5xjBva582';
export const codeToPassword = code => 'munparun-' + String(code).trim();
