import { cli, Strategy } from '@jackwener/opencli/registry';
import { CliError } from '@jackwener/opencli/errors';
import { getActiveGroupId, ensureZsxqAuth, ensureZsxqPage, fetchFirstJson, getCommentsFromResponse, getTopicUrl, getTopicsFromResponse, summarizeComments, toTopicRow, } from './utils.js';
cli({
    site: 'zsxq',
    name: 'topic',
    description: '获取单个话题详情和评论',
    domain: 'wx.zsxq.com',
    strategy: Strategy.COOKIE,
    browser: true,
    args: [
        { name: 'id', required: true, positional: true, help: 'Topic ID' },
        { name: 'group_id', help: 'Group ID (optional; defaults to active group in Chrome)' },
        { name: 'comment_limit', type: 'int', default: 20, help: 'Number of comments to fetch' },
    ],
    columns: ['topic_id', 'type', 'author', 'title', 'comments', 'likes', 'comment_preview', 'url'],
    func: async (page, kwargs) => {
        await ensureZsxqPage(page);
        await ensureZsxqAuth(page);
        const topicId = String(kwargs.id);
        const groupId = String(kwargs.group_id || await getActiveGroupId(page));
        const commentLimit = Math.max(1, Number(kwargs.comment_limit) || 20);

        // Fetch the topic list from the group and find the matching topic.
        // The /v2/topics/{id} endpoint returns 1007 for all topics.
        // Using the list endpoint with a large count is a reliable workaround.
        const { data } = await fetchFirstJson(page, [
            `https://api.zsxq.com/v2/groups/${groupId}/topics?scope=all&count=20`,
        ]);
        const topics = getTopicsFromResponse(data);
        const topic = topics.find((t) => String(t.topic_id ?? t.id) === topicId);

        if (!topic) {
            // Try without group scope - some topics may be in other groups
            const fallbackResp = await fetchFirstJson(page, [
                `https://api.zsxq.com/v2/dynamics?scope=general&count=200`,
            ]);
            const respData = fallbackResp.data?.resp_data ?? fallbackResp.data;
            const dynamics = respData?.dynamics ?? [];
            const matched = dynamics.find((d) => {
                const t = d.topic;
                return t && String(t.topic_id ?? t.id) === topicId;
            });
            if (matched?.topic) {
                const t = matched.topic;
                const tGroupId = t.group?.topic_group_id || t.group_id;
                let commentPreview = '';
                try {
                    const commentsResp = await fetchFirstJson(page, tGroupId
                        ? [`https://api.zsxq.com/v2/groups/${tGroupId}/topics/${topicId}/comments?sort=asc&count=${commentLimit}`]
                        : [`https://api.zsxq.com/v2/topics/${topicId}/comments?sort=asc&count=${commentLimit}`]
                    );
                    const comments = commentsResp.ok ? getCommentsFromResponse(commentsResp.data) : [];
                    commentPreview = summarizeComments(comments, 5);
                } catch (_) {
                    commentPreview = '(评论获取失败)';
                }
                return [{
                    ...toTopicRow({ ...t, comments: [] }),
                    comment_preview: commentPreview,
                    url: getTopicUrl(t.topic_id ?? topicId),
                }];
            }
            throw new CliError('NOT_FOUND', `Topic ${topicId} not found in group ${groupId}`);
        }

        // Fetch comments for the found topic (may fail with 1059 for some topics)
        let comments = [];
        try {
            const commentsResp = await fetchFirstJson(page, [
                `https://api.zsxq.com/v2/groups/${groupId}/topics/${topicId}/comments?sort=asc&count=${commentLimit}`,
            ]);
            comments = commentsResp.ok ? getCommentsFromResponse(commentsResp.data) : [];
        } catch (_) {
            // 1059 or other errors — skip; toTopicRow already has preview from list API
        }

        return [{
            ...toTopicRow({ ...topic, comments }),
            url: getTopicUrl(topic.topic_id ?? topicId),
        }];
    },
});
