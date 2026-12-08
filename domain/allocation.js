// 有界 DFS 抢位求解：
// 1) 所有有来料的新键必须接入；满位只能牺牲必保区外的声部，退出永不复位。
// 2) 合规演奏优先最大化必保区外声部实际可播总帧数。
// 3) 同分在首处不同的抢位沿用旧优先级（先松手、后最早起拍）。
// 4) 无解时返回最早不能满足累计要求的帧。
export function solveAllocation({notes, protectedAt, maximum, length, admittable = () => true, nodeLimit = 200000}) {
  const starts = new Map();
  for (const note of notes) {
    if (!admittable(note)) continue; // 无键区覆盖的键没有来料，不参与抢位。
    if (!starts.has(note.start)) starts.set(note.start, []);
    starts.get(note.start).push(note);
  }
  const eventFrames = [...starts.keys()].sort((a, b) => a - b);
  let nodes = 0;
  let earliestFailure = length;
  let best = {score: -1, decisions: null};

  // 旧优先级序：接入 < 牺牲；牺牲按先松手（已松手排前）、后最早起拍排列。
  function decisionRank(decision) {
    if (decision.kind === 'place') return -1;
    const stolen = decision.stolen;
    return (stolen.held ? 1 : 0) * 1_000_000_000 + stolen.start;
  }

  // 同分在首处不同的抢位沿用旧优先级：比较首个不同决策的旧优先级。
  function preferIncoming(candidate, incumbent) {
    for (let i = 0; i < candidate.length; i += 1) {
      const diff = decisionRank(candidate[i]) - decisionRank(incumbent[i]);
      if (diff !== 0) return diff < 0;
    }
    return false;
  }

  function isProtected(voice, frame) {
    const mark = protectedAt[frame];
    if (mark == null) return false;
    if (frame < voice.note.start || frame >= voice.note.end) return false;
    return mark === '*' || mark === voice.note.key;
  }

  // 旧复音淘汰优先级：已松手者先牺牲；同为按住时起拍更早者先牺牲。
  function victimRank(voice, frame) {
    return (voice.note.end > frame ? 1 : 0) * 1_000_000_000 + voice.note.start;
  }

  function finish(decisions, score) {
    if (best.decisions === null || score > best.score ||
      (score === best.score && preferIncoming(decisions, best.decisions))) {
      best = {score, decisions: decisions.slice()};
    }
  }

  // 校验 [from, to) 内每帧的必保累计要求；不满足返回最早失败帧。
  function checkProtected(active, from, to) {
    for (let f = from; f < to; f += 1) {
      if (protectedAt[f] != null && !active.some((voice) => isProtected(voice, f))) return f;
    }
    return -1;
  }

  // 必保区外 [from, to) 的实际可播帧数。
  function playableScore(active, from, to) {
    let gained = 0;
    for (let f = from; f < to; f += 1) {
      if (protectedAt[f] == null) gained += active.filter((v) => v.endFrame > f).length;
    }
    return gained;
  }

  // stage：即将处理的事件帧下标；active 已反映此前所有决策。
  function dfs(stage, fromFrame, active, decisions, score) {
    nodes += 1;
    if (nodes > nodeLimit) throw new Error('抢位搜索超出节点上限，请缩小引用规模');

    if (stage >= eventFrames.length) {
      const failure = checkProtected(active, fromFrame, length);
      if (failure >= 0) {
        if (failure < earliestFailure) earliestFailure = failure;
        return;
      }
      finish(decisions, score + playableScore(active, fromFrame, length));
      return;
    }

    const eventFrame = eventFrames[stage];
    // 事件帧之前的区间先做必保校验与计分。
    const failure = checkProtected(active, fromFrame, eventFrame);
    if (failure >= 0) {
      if (failure < earliestFailure) earliestFailure = failure;
      return;
    }
    const nextScore = score + playableScore(active, fromFrame, eventFrame);
    const live = active.filter((v) => v.endFrame > eventFrame);
    admit(live, starts.get(eventFrame), 0, eventFrame, decisions, stage, nextScore);
  }

  // 同一事件帧内逐个接入新键，全部接纳后才推进到下一阶段。
  function admit(active, incoming, index, frame, decisions, stage, score) {
    if (index === incoming.length) {
      dfs(stage + 1, frame + 1, active, decisions, score);
      return;
    }
    const note = incoming[index];
    const choices = [];
    if (active.length < maximum) {
      choices.push({kind: 'place', victimIndex: -1});
    } else {
      const candidates = active
        .map((voice, victimIndex) => ({voice, victimIndex}))
        .filter(({voice}) => !isProtected(voice, frame))
        .sort((x, y) => victimRank(x.voice, frame) - victimRank(y.voice, frame));
      for (const {victimIndex} of candidates) choices.push({kind: 'steal', victimIndex});
    }
    if (choices.length === 0) return; // 满位且全部受保护：新键无法接入，剪枝。

    for (const choice of choices) {
      const nextActive = active.slice();
      let stolen = null;
      if (choice.kind === 'steal') {
        [stolen] = nextActive.splice(choice.victimIndex, 1);
      }
      nextActive.push({note, startFrame: frame, endFrame: note.end});
      decisions.push({
        frame,
        noteId: note.id,
        key: note.key,
        kind: choice.kind,
        stolen: stolen
          ? {noteId: stolen.note.id, key: stolen.note.key, start: stolen.startFrame, held: stolen.note.end > frame}
          : null
      });
      admit(nextActive, incoming, index + 1, frame, decisions, stage, score);
      decisions.pop();
    }
  }

  dfs(0, 0, [], [], 0);
  if (best.decisions === null) {
    return {ok: false, earliestFailure, decisions: [], score: 0};
  }
  return {ok: true, earliestFailure: null, decisions: best.decisions, score: best.score};
}

export function buildProtectedAt(zones, length) {
  const marks = new Array(length).fill(null);
  for (const zone of zones) {
    for (let f = zone.interval[0]; f < zone.interval[1] && f < length; f += 1) {
      marks[f] = zone.key == null ? '*' : zone.key;
    }
  }
  return marks;
}
