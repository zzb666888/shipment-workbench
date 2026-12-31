"""隔离运行 WPS。仅保存来料暂存文件，其余工作簿只读打开。"""
import base64,json,sys,tempfile
from pathlib import Path
import win32com.client as com

def check(ok,why):
    if not ok:raise ValueError(why)

def inspect_paint(ws,q):
    n=q['row']
    check(ws.Shapes.Count==q['count'],'WPS 回读油漆图片数量不符。')
    check(ws.Range('O'+str(n)).Value=='日期：' and str(ws.Range('P'+str(n)).Value)==q['stamp'],'WPS 回读油漆日期不符。')
    check(ws.Range('P'+str(n)).MergeArea.Address=='$P$'+str(n)+':$Q$'+str(n+1),'油漆日期合并范围错误。')
    import fitz
    with tempfile.TemporaryDirectory(dir=Path(q['path']).parent) as folder:
        pdf=str(Path(folder)/'check.pdf')
        ws.PageSetup.PrintArea=f'A{n-12}:S{n+5}'
        ws.PageSetup.Orientation=2
        ws.PageSetup.Zoom=False
        ws.PageSetup.FitToPagesWide=1
        ws.PageSetup.FitToPagesTall=1
        ws.ExportAsFixedFormat(0,pdf)
        with fitz.open(pdf) as report:
            check(len(report)==1,'油漆预览分页异常。')
            pix=report[0].get_pixmap(matrix=fitz.Matrix(1.6,1.6),alpha=False)
            return dict(preview=base64.b64encode(pix.tobytes('png')).decode())

def arrival(ws,q):
    count=ws.Shapes.Count
    bottom=max([ws.Shapes(i).Top+ws.Shapes(i).Height for i in range(1,count+1)] or [0])
    first=ws.UsedRange.Row+ws.UsedRange.Rows.Count
    while ws.Rows(first).Top<bottom+1:first+=1
    def cell(r,col,value):
        target=ws.Range(col+str(r))
        if isinstance(value,str):target.NumberFormat='@'
        target.Value=value
        check(not target.HasFormula,'写入内容被识别成公式，未保存。')
    rows=q['lines']
    for j,line in enumerate([['品名','型号','单位','数量','备注']]+rows):
        r=first+j
        ws.Range(f'B{r}:C{r}').Merge()
        ws.Range(f'F{r}:P{r}').Merge()
        for col,value in zip('ABDEF',line):cell(r,col,value)
    total=first+len(rows)+1
    ws.Range(f'F{total}:P{total}').Merge()
    cell(total,'A','合计');cell(total,'E',q['meters']);cell(total,'F',q['summary'])
    block=ws.Range(f'A{first}:P{total}')
    block.Font.Name='宋体';block.Font.Size=11
    block.VerticalAlignment=-4108;block.HorizontalAlignment=-4108
    block.Borders.LineStyle=1;block.WrapText=True
    ws.Range(f'E{first+1}:E{total}').NumberFormat='0.00'
    ws.Range(f'A{first}:P{first}').Font.Bold=True
    ws.Range(f'A{total}:P{total}').Font.Bold=True
    for j,line in enumerate([['','','','','']]+rows+[['','','','',q['summary']]]):
        height=max(1,(len(line[-1])+30)//31,(len(line[1])+14)//15)
        ws.Rows(first+j).RowHeight=min(380,19*height)
    cell(total+1,'A','备注图片:')
    y=ws.Rows(total+2).Top
    for p in q['images']:
        pic=ws.Shapes.AddPicture(p['path'],False,True,ws.Range('A1').Left,y,p['w'],p['h'])
        pic.AlternativeText='SWB#'+p['hash']
        y=pic.Top+pic.Height+6
    r=total+2
    while ws.Rows(r).Top<y:r+=1
    for start,end,caption in [('W','W','日期：'),('X','Z',q['stamp'])]:
        m=ws.Range(f'{start}{r}:{end}{r+1}');m.Merge()
        m.Font.Name='宋体';m.Font.Size=11;m.Font.Bold=True
        m.HorizontalAlignment=-4108;m.VerticalAlignment=-4108
        cell(r,start,caption)
    ws.Range(f'{r+2}:{r+3}').Interior.Color=255
    check(ws.Shapes.Count==count+len(q['images']),'WPS 未写全照片。')
    return dict(start=first,end=r+3,dateRow=r,total=count+len(q['images']),totalRow=total)

def run(q):
    p=Path(q['path']).resolve(strict=True)
    check(q['mode'] in ('paint','arrival') and p.name.endswith('.stage.xlsx'),'只允许操作暂存表。')
    app=com.DispatchEx('KET.Application')
    try:
        app.Visible=False;app.DisplayAlerts=False
        try:app.AutomationSecurity=3
        except Exception:pass
        book=app.Workbooks.Open(str(p),0,q['mode']=='paint')
        try:
            ws=book.Worksheets(1)
            check(book.Worksheets.Count==1 and ws.Name=='Sheet1','工作表名称或数量不同，请核对。')
            if q['mode']=='paint':return inspect_paint(ws,q)
            check(not book.ReadOnly,'来料暂存表只读。')
            result=arrival(ws,q)
            book.Save()
            return result
        finally:book.Close(False)
    finally:app.Quit()

if __name__=='__main__':
    try:print(json.dumps(run(json.load(sys.stdin))))
    except Exception as exc:print(json.dumps(dict(error='WPS 校验失败，未替换原表。'+str(exc)[:220])))
