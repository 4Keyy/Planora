// A single signed-in reader crosses the one-minute window without a burst.
// Keep this workload separate from the shared-account saturation scenarios.
import { readTodoList, setup } from './todo-list.js';
import { sleep } from 'k6';

export { setup };

export const options = {
  scenarios: {
    reader: { executor: 'shared-iterations', vus: 1, iterations: 65, maxDuration: '2m' },
  },
  thresholds: {
    http_req_failed: ['rate<0.01'],
    'http_req_duration{name:todo_list}': ['p(95)<400', 'p(99)<800'],
    'http_reqs{name:todo_list}': ['count==65'],
    checks: ['rate==1'],
  },
};

export default function (session) {
  readTodoList(session);
  sleep(1);
}
