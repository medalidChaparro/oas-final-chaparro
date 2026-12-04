import http from 'k6/http';
import { check } from 'k6';

// Uso: k6 run -e BASE_URL=https://<tu-dominio>.cloudfront.net scripts/load-test-k6.js
export const options = {
  stages: [
    { duration: '30s', target: 40 },
    { duration: '2m', target: 80 },
    { duration: '30s', target: 10 },
  ],
};

const BASE_URL = __ENV.BASE_URL || 'http://localhost:8080';

export default function () {
  const res = http.get(`${BASE_URL}/api/menu`);
  check(res, { 'status is 200': (r) => r.status === 200 });
}
