// 仅核算用户明确陈述的同一笔整件订单，不读取台账或模型回复。
(function () {
  'use strict';
  const units = '支根件张块个套箱包捆卷台袋片条桶只瓶组';
  const qty = `(\\d{1,9})([${units}])`;
  const boundary = new RegExp(`(\\d[${units}])(?=还差|还缺|还剩|又)`, 'g');
  const time = '(?:今天|昨天|今早|上午|下午|刚才|刚刚|刚|现在|目前)?';
  const order = new RegExp(`^([一-龥A-Za-z]{0,24}?)(?:订购|预订|采购|下单|订|定)(?:了)?(?:共|总共|一共)?${qty}`);
  const receipt = '(?:到货|收到|送到|送来|到|来|收)了?';
  const first = new RegExp('^'+time+'(?:一共|总共|累计|实际|已经|已|才|只)?'+receipt+qty);
  const extra = new RegExp('^'+time+'又'+receipt+qty);
  const question = new RegExp(`^(?:那|这单|现在|目前)?(?:帮我算一下|帮我算算)?(?:还差|差|还缺|还剩|还有|还欠)(?:几|多少)([${units}])?(?:没到|未到|没送|没收到)?(?:呢|啊)?$`);
  const writing = /^(?:请)?(?:你)?(?:帮我|帮忙)?(?:整理一下这件事|整理一下|写(?:一句|一条|一段|个)?(?:提醒对方送货的|催货的?|催送货的?)微信|提醒对方送货|催一下货)$/;

  function parse(value) {
    if (typeof value !== 'string' || value.length > 300) return null;
    let s = value.normalize('NFKC').replace(/[\r\n。!;、]/g, ',').replace(/\s+/g, '').replace(/^,+|,+$/g, '');
    if (!s || /如果|假如|假设|可能|应该|预计|约|大概|计划|准备|打算|明天|不是|没有|更正|改成|退货|取消|另|或者|还是|确定|决定|暂定|各订|各定|据说|听说|似乎|貌似|也许|估计|好像/.test(s)) return null;
    s = s.replace(boundary, '$1,');
    // 无标点时仅在明确的到货短语前切分，保留前一项的品名做一致性校验。
    s = s.replace(new RegExp('(\\d['+units+'][一-龥A-Za-z]{0,16}?)(?='+time+'(?:已|只|又)?'+receipt+qty+')','g'),'$1,');
    const base = s.match(order);
    const events = [];
    if (base) {
      if (/[不没未想要拟将再又各或每]|原本|原来|之前说/.test(base[1])) return null;
      s = s.slice(base[0].length);
      const end = s.indexOf(',');
      if (end < 0) return null;
      const material = s.slice(0, end);
      if (!/^[一-龥A-Za-z]{0,16}$/.test(material) || /多|左右|以上|以下|和|及|或|加|到|收|送|又/.test(material)) return null;
      events.push({ordered: +base[2], unit: base[3], material, project: base[1].replace(/(?:我们|我|今天|昨天|一共|总共|共)+$/, '')});
      s = s.slice(end + 1);
    }
    let asked = false;
    for (const part of s.split(/,+|(?<=\?)/)) {
      if (!part) continue;
      const needFirst = base && events.length === 1;
      const m = part.match(needFirst ? first : extra);
      if (m && !asked) {
        const rest = part.slice(m[0].length).replace(/了$/, '');
        if (rest && !/^[一-龥A-Za-z]{1,16}$/.test(rest)) return null;
        events.push({count: +m[1], unit: m[2], material: rest});
      } else {
        const clause = part.replace(/\?$/, '');
        const q = clause.match(question);
        if (needFirst || (!q && !writing.test(clause))) return null;
        if (q) events.push({unit: q[1]});
        asked = true;
      }
    }
    return events.length && (!base || events.length > 1) ? events : null;
  }

  window.checkArrival = function (history, text) {
    const events = parse(text);
    if (!events) return null;
    const recent = Array.isArray(history) ? history.slice(-10) : [];
    // 只回看连续的相关用户消息，遇到新订单或话题中断就停止。
    while (events[0].ordered === undefined && recent.length) {
      const turn = recent.pop();
      if (turn?.role === 'assistant') continue;
      const prev = turn?.role === 'user' && parse(turn.text);
      if (!prev) return null;
      events.unshift(...prev);
    }
    const {ordered, unit, material, project} = events[0];
    if (!ordered || events.some(e => (e.unit && e.unit !== unit) || (e.material && e.material !== material))) return null;
    const counts = events.slice(1).map(e => e.count).filter(n => n !== undefined);
    // 同数量追加被复述时无法判定是否为两次到货，交还对话处理。
    const additions = counts.slice(1);
    if (!counts.length || additions.includes(0) || new Set(additions).size !== additions.length) return null;
    const arrived = counts.reduce((sum, n) => sum + n, 0);
    const left = ordered - arrived;
    if (left < 0) return null;
    const received = counts.length > 1 ? counts.join(' + ') + ' = ' : '';
    const detail = `已到 ${received}${arrived} ${unit}，${left ? '还差' : '已到齐，差额'} ${ordered} - ${arrived} = ${left} ${unit}。`;
    return {ordered, arrived, left, unit, detail, project, material};
  };
})();
