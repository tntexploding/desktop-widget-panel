const test = require('node:test');
const assert = require('node:assert/strict');
const {
  DEFAULT_SIMULATION_SOURCE,
  parseAggregationSimulationSource,
  runAggregationSimulation,
} = require('../dist/main/aggregation-simulator');

function request(overrides = {}) {
  return {
    sourceText: DEFAULT_SIMULATION_SOURCE,
    sourceName: 'test fixture',
    now: '2026-08-28T20:30:00+08:00',
    topicWindowMinutes: 120,
    maxTopics: 20,
    interests: {
      positiveKeywords: ['操作系统', 'Codex', '作业'],
      negativeKeywords: ['广告'],
      announcementKeywords: ['通知', '截止', '调整'],
    },
    groupPriorities: { 班级通知群: 3, 开发学习群: 2, 娱乐闲聊群: 1 },
    ...overrides,
  };
}

test('simulation uses the production engine locally and exposes score factors', () => {
  const result = runAggregationSimulation(request());

  assert.equal(result.safety.localOnly, true);
  assert.equal(result.safety.networkRequests, 0);
  assert.equal(result.messageCount, 10);
  assert.ok(result.topics.length >= 3);
  assert.ok(result.topics.length < result.messageCount);
  assert.match(result.topics[0].title, /操作系统|作业|通知/);
  assert.equal(result.topics[0].scoreExplanation.finalScore, result.topics[0].interestScore);
  assert.ok(result.topics[0].scoreExplanation.factors.some((factor) => factor.id === 'positive' && factor.value > 0));
});

test('simulation feedback is reversible and updates learned keyword weights', () => {
  const initial = runAggregationSimulation(request());
  const topic = initial.topics.find((candidate) => candidate.keywords.length > 0);
  assert.ok(topic);

  const learned = runAggregationSimulation(request({
    feedback: initial.feedback,
    feedbackAction: { topicId: topic.id, feedback: 'interested' },
  }));
  const updated = learned.topics.find((candidate) => candidate.id === topic.id);
  assert.equal(updated.feedback, 'interested');
  assert.ok(learned.learnedKeywords.some((item) => item.weight > 0));
  assert.ok(updated.scoreExplanation.factors.some((factor) => factor.id === 'feedback' && factor.value === 35));

  const cleared = runAggregationSimulation(request({
    feedback: learned.feedback,
    feedbackAction: { topicId: topic.id, feedback: 'clear' },
  }));
  assert.equal(cleared.topics.find((candidate) => candidate.id === topic.id).feedback, null);
});

test('simulation accepts JSON fixtures and reports rejected entries', () => {
  const parsed = parseAggregationSimulationSource(JSON.stringify({ messages: [
    { group: '课程群', sender: '老师', text: '通知：考试改到周五', sentAt: '2026-08-28T10:00:00+08:00' },
    { group: '课程群', sender: '同学' },
    { group: '课程群', sender: '同学B', content: [{ type: 'text', text: '考试地点不变' }] },
  ] }), new Date('2026-08-28T12:00:00+08:00'));

  assert.equal(parsed.mode, 'json');
  assert.equal(parsed.messages.length, 2);
  assert.equal(parsed.rejectedEntries.length, 1);
});
