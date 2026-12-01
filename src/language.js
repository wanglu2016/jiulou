export const english=document.documentElement.lang==='en';
export const l=(zh,en)=>english?en:zh;
const errors={
  '题目已不可用。':'This question is no longer available.',
  '题目不存在或不属于你。':'Question not found or you are not its author.',
  '本账号已用完这道题的两次答题机会。':'You have used both attempts for this question.',
  '当前楼层还不能在这里发言。':'Reach this floor to post here.',
  '昵称最多 40 字。':'Use up to 40 characters for your nickname.',
  '本层出题权属于楼上居民和本层前九名。':'Only residents above this floor and the top nine here can set questions.',
  '标题须为 1 至 200 字。':'Use 1–200 characters for the title.',
  '楼层已整体下沉，请刷新后重试。':'The floors have shifted. Reload and try again.',
  '楼层无效。':'Invalid floor.',
  '正文须为 1 至 20000 字。':'Use 1–20,000 characters for the body.',
  '讨论主题已变化，请重新打开。':'Reopen the discussion and try again.',
  '该讨论不可访问。':'This discussion is beyond your reading floor.',
  '请先登录。':'Sign in first.',
  '请填写题干和至少两个选项，选项总长须在 128 KB 内。':'Add a question and at least two options. Options together must fit in 128 KB.',
  '请选择有效的选项。':'Select valid options.',
  '选项不能留空或重复。':'Options must be distinct and nonempty.',
  '需成为本层或楼上居民才能答题。':'Reach this floor to submit an answer.'
};
export const serverMessage=m=>english&&Object.hasOwn(errors,m)?errors[m]:m;
