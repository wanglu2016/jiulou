const copy=document.querySelector('#copy-invitation'), status=document.querySelector('#copy-status');
const invitation=document.querySelector('#invitation'),en=document.documentElement.lang==='en';
copy.hidden=false;
copy.addEventListener('click',async()=>{
  try {
    await navigator.clipboard.writeText(invitation.textContent);
    status.textContent=en?'Copied.':'已复制。';
  } catch {
    const range=document.createRange();
    range.selectNodeContents(invitation);
    const selection=window.getSelection();
    selection.removeAllRanges();selection.addRange(range);
    status.textContent=en?'Invitation selected. Use Copy.':'已选中邀请语，可手动复制。';
  }
});
