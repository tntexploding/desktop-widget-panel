const test = require('node:test');
const assert = require('node:assert/strict');
const {
  buildAggregatedTopics,
  normalizeGroupMessage,
  updateAggregationFeedback,
} = require('../dist/main/aggregation-engine');

const groups = [
  { id: '10001', name: '班级群', enabled: true, priority: 3 },
  { id: '10002', name: '技术群', enabled: true, priority: 2 },
];

const interests = {
  positiveKeywords: ['操作系统', '编程'],
  negativeKeywords: ['广告'],
  announcementKeywords: ['通知', '调整', '截止'],
};

function message(groupId, id, senderName, text, sentAt) {
  return normalizeGroupMessage({
    messageId: id,
    time: sentAt.getTime() / 1000,
    senderId: id + 100,
    senderName,
    content: [{ type: 'text', text }],
  }, groups.find((group) => group.id === groupId));
}

test('aggregation engine clusters one discussion and ranks configured interests', () => {
  const now = new Date('2026-08-27T12:00:00+08:00');
  const messages = [
    message('10001', 1, '老师', '通知：操作系统课程调整到N楼329', new Date(now.getTime() - 50 * 60000)),
    message('10001', 2, '同学A', '操作系统是周一上午吗？', new Date(now.getTime() - 45 * 60000)),
    message('10001', 3, '同学B', '对，课程调整后的教室是N楼329', new Date(now.getTime() - 40 * 60000)),
    message('10002', 4, '开发者', 'Vite构建问题已经修好了', new Date(now.getTime() - 35 * 60000)),
  ].filter(Boolean);

  const topics = buildAggregatedTopics(messages, groups, {
    now,
    topicWindowMinutes: 120,
    maxTopics: 20,
    interests,
    feedback: { topics: {}, learnedKeywordWeights: {} },
  });

  assert.equal(topics.length, 2);
  assert.equal(topics[0].messageCount, 3);
  assert.match(topics[0].title, /操作系统/);
  assert.ok(topics[0].interestScore > topics[1].interestScore);
  assert.ok(topics[0].sources.some((source) => source.groupName === '班级群'));
});

test('topic feedback updates learned keyword weights and future ranking', () => {
  const now = new Date('2026-08-27T12:00:00+08:00');
  const normalized = message('10002', 5, '成员', 'Rust 编程学习资料整理', new Date(now.getTime() - 60000));
  const initialFeedback = { topics: {}, learnedKeywordWeights: {} };
  const initialTopic = buildAggregatedTopics([normalized], groups, {
    now,
    topicWindowMinutes: 120,
    maxTopics: 20,
    interests,
    feedback: initialFeedback,
  })[0];
  const learned = updateAggregationFeedback(initialFeedback, initialTopic, 'interested', now);
  const reranked = buildAggregatedTopics([normalized], groups, {
    now,
    topicWindowMinutes: 120,
    maxTopics: 20,
    interests,
    feedback: learned,
  })[0];

  assert.equal(reranked.feedback, 'interested');
  assert.ok(reranked.interestScore > initialTopic.interestScore);
  assert.ok(Object.values(learned.learnedKeywordWeights).some((weight) => weight > 0));
});

test('blank and duplicate keywords do not inflate topic scores', () => {
  const now = new Date('2026-08-27T12:00:00+08:00');
  const normalized = message('10002', 6, '成员', 'Vite 构建已经完成', new Date(now.getTime() - 60000));
  const topics = buildAggregatedTopics([normalized], groups, {
    now,
    topicWindowMinutes: 120,
    maxTopics: 20,
    interests: {
      positiveKeywords: ['', '  ', 'Vite', 'vite'],
      negativeKeywords: ['', ' '],
      announcementKeywords: [],
    },
    feedback: { topics: {}, learnedKeywordWeights: {} },
  });

  const positive = topics[0].interestScore;
  const baseline = buildAggregatedTopics([normalized], groups, {
    now,
    topicWindowMinutes: 120,
    maxTopics: 20,
    interests: { positiveKeywords: [], negativeKeywords: [], announcementKeywords: [] },
    feedback: { topics: {}, learnedKeywordWeights: {} },
  })[0].interestScore;
  assert.ok(positive > baseline);
  assert.ok(positive - baseline < 30);
});
