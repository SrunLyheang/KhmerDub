import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assertVideoId } from '../core/progress.js';
import { parseVideoUrl, urlFor } from './sources.js';

const GOOD: [string, string, string][] = [
  ['https://www.youtube.com/watch?v=dQw4w9WgXcQ', 'dQw4w9WgXcQ', 'https://www.youtube.com/watch?v=dQw4w9WgXcQ'],
  ['https://youtu.be/dQw4w9WgXcQ', 'dQw4w9WgXcQ', 'https://www.youtube.com/watch?v=dQw4w9WgXcQ'],
  ['https://www.youtube.com/shorts/dQw4w9WgXcQ', 'dQw4w9WgXcQ', 'https://www.youtube.com/watch?v=dQw4w9WgXcQ'],
  ['https://www.youtube.com/watch?v=dQw4w9WgXcQ&list=PL123&index=2', 'dQw4w9WgXcQ', 'https://www.youtube.com/watch?v=dQw4w9WgXcQ'],
  ['https://www.bilibili.com/video/BV1GJ411x7h7/?spm_id_from=333.1007', 'bilibili-BV1GJ411x7h7', 'https://www.bilibili.com/video/BV1GJ411x7h7'],
  ['https://www.bilibili.com/en/video/BV1LMHj6bE2E/?spm_id_from=333.337.search-card.all.click', 'bilibili-BV1LMHj6bE2E', 'https://www.bilibili.com/video/BV1LMHj6bE2E'],
  ['https://m.bilibili.com/video/BV1GJ411x7h7', 'bilibili-BV1GJ411x7h7', 'https://www.bilibili.com/video/BV1GJ411x7h7'],
  ['https://www.bilibili.com/video/BV1GJ411x7h7?p=3', 'bilibili-BV1GJ411x7h7_p3', 'https://www.bilibili.com/video/BV1GJ411x7h7?p=3'],
  ['https://www.bilibili.com/video/av170001', 'bilibili-av170001', 'https://www.bilibili.com/video/av170001'],
  ['https://www.bilibili.tv/en/video/4801046953597440?bstar_from=bstar-web.ugc-video-detail.related-recommend.all', 'bilitv-4801046953597440', 'https://www.bilibili.tv/en/video/4801046953597440'],
  ['https://www.bilibili.tv/th/play/1048837/11246489', 'bilitv-1048837_11246489', 'https://www.bilibili.tv/en/play/1048837/11246489'],
  ['https://www.douyin.com/video/7412345678901234567','douyin-7412345678901234567', 'https://www.douyin.com/video/7412345678901234567'],
  ['https://www.douyin.com/jingxuan?modal_id=7412345678901234567', 'douyin-7412345678901234567', 'https://www.douyin.com/video/7412345678901234567'],
  ['https://www.ixigua.com/7412345678901234567?logTag=abc', 'xigua-7412345678901234567', 'https://www.ixigua.com/7412345678901234567?wid_try=1'],
  ['https://www.tiktok.com/@some.user/video/7412345678901234567?lang=en', 'tiktok-7412345678901234567', 'https://www.tiktok.com/@_/video/7412345678901234567'],
  ['https://v.youku.com/v_show/id_XNDQ4MjA5ODc2MA==.html', 'youku-XNDQ4MjA5ODc2MA', 'https://v.youku.com/v_show/id_XNDQ4MjA5ODc2MA.html'],
  ['https://www.iqiyi.com/v_19rrok4nt0.html', 'iqiyi-v_19rrok4nt0', 'https://www.iqiyi.com/v_19rrok4nt0.html'],
  ['https://weibo.com/tv/show/1034:4797699866951785', 'weibotv-1034_4797699866951785', 'https://weibo.com/tv/show/1034:4797699866951785'],
  ['https://weibo.com/7827771738/N4xlMvjhI', 'weibo-7827771738_N4xlMvjhI', 'https://weibo.com/7827771738/N4xlMvjhI'],
  ['https://youtube.com/watch?v=dQw4w9WgXcQ', 'dQw4w9WgXcQ', 'https://www.youtube.com/watch?v=dQw4w9WgXcQ'],
  ['https://m.youtube.com/watch?v=dQw4w9WgXcQ&t=30s', 'dQw4w9WgXcQ', 'https://www.youtube.com/watch?v=dQw4w9WgXcQ'],
  ['https://www.youtube.com/shorts/dQw4w9WgXcQ/?feature=share', 'dQw4w9WgXcQ', 'https://www.youtube.com/watch?v=dQw4w9WgXcQ'],
  ['https://www.youtube.com/embed/dQw4w9WgXcQ', 'dQw4w9WgXcQ', 'https://www.youtube.com/watch?v=dQw4w9WgXcQ'],
  ['https://www.youtube.com/live/dQw4w9WgXcQ?si=abc', 'dQw4w9WgXcQ', 'https://www.youtube.com/watch?v=dQw4w9WgXcQ'],
  ['https://youtu.be/dQw4w9WgXcQ/?si=abc', 'dQw4w9WgXcQ', 'https://www.youtube.com/watch?v=dQw4w9WgXcQ'],
  ['https://www.bilibili.com/s/video/BV1GJ411x7h7', 'bilibili-BV1GJ411x7h7', 'https://www.bilibili.com/video/BV1GJ411x7h7'],
  ['https://m.bilibili.tv/en/video/4801046953597440', 'bilitv-4801046953597440', 'https://www.bilibili.tv/en/video/4801046953597440'],
  ['https://www.iesdouyin.com/share/video/7412345678901234567/?region=CN', 'douyin-7412345678901234567', 'https://www.douyin.com/video/7412345678901234567'],
  ['https://douyin.com/video/7412345678901234567', 'douyin-7412345678901234567', 'https://www.douyin.com/video/7412345678901234567'],
  ['https://tiktok.com/@some.user/video/7412345678901234567', 'tiktok-7412345678901234567', 'https://www.tiktok.com/@_/video/7412345678901234567'],
  ['https://m.youku.com/video/id_XNDQ4MjA5ODc2MA==.html', 'youku-XNDQ4MjA5ODc2MA', 'https://v.youku.com/v_show/id_XNDQ4MjA5ODc2MA.html'],
  ['https://m.iqiyi.com/v_19rrok4nt0.html', 'iqiyi-v_19rrok4nt0', 'https://www.iqiyi.com/v_19rrok4nt0.html'],
  ['https://video.weibo.com/show?fid=1034:4797699866951785', 'weibotv-1034_4797699866951785', 'https://weibo.com/tv/show/1034:4797699866951785'],
];

const BAD = [
  'http://www.youtube.com/watch?v=dQw4w9WgXcQ',
  'https://example.com/x',
  'https://evil.com/watch?v=dQw4w9WgXcQ',
  'javascript:alert(1)',
  'https://youtu.be/abc;ls',
  'https://youtu.be/dQw4w9WgXcQ;rm -rf ~',
  'https://www.youtube.com/watch?v=dQw4w9WgXcQ;rm -rf',
  'https://www.youtube.com/playlist?list=PL123',
  'https://www.youtube.com/watch?list=PL123',
  'https://www.bilibili.com/video/BV1GJ411x7h7/../../etc',
  'https://www.bilibili.com/bangumi/play/ep123456',
  'https://www.douyin.com/user/MS4wLjABAAAA',
  'https://www.douyin.com/video/123',
  'https://b23.tv/AbCdEf',
  'https://v.douyin.com/iRNBho6u/',
  'https://weibo.com/tv/show/1034:../x',
  'https://m.youtube.com/playlist?list=PL123',
  '',
];

test('each site link becomes a job id and a canonical URL, and urlFor gives the URL back', () => {
  for (const [link, id, url] of GOOD) {
    assert.deepEqual([parseVideoUrl(link).id, parseVideoUrl(link).url], [id, url], link);
    assert.equal(urlFor(id), url, id);
    assertVideoId(id);
    assertVideoId(`${id}-r2`);
  }
});

test('bad links, other pages of the sites and short share links are refused', () => {
  for (const bad of BAD) assert.throws(() => parseVideoUrl(bad), Error, JSON.stringify(bad));
  assert.throws(() => parseVideoUrl('https://b23.tv/AbCdEf'), /short share link/);
});

test('urlFor has no link for local files and re-renders', () => {
  for (const id of ['local-0a1b2c3d', 'dQw4w9WgXcQ-r2', 'bilibili-BV1GJ411x7h7-r2', 'nosuch-abcdefgh']) assert.equal(urlFor(id), null, id);
});
