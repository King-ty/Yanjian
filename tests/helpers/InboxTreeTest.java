package app.yanjian.mobile;
import java.util.*;

public final class InboxTreeTest implements InboxTree.Source {
    final Map<String, List<InboxTree.Entry>> trees = new HashMap<>();
    int details, calls, broken;
    boolean truncated;
    static String sha(int i) { return String.format("%040x", i); }
    static InboxTree.Entry row(String path, int id, boolean tree) {
        return new InboxTree.Entry(path, sha(id), tree);
    }
    static void check(boolean yes) {
        if (!yes) throw new AssertionError();
    }
    public InboxTree.Page list(String oid) {
        calls++;
        return new InboxTree.Page(trees.get(oid), truncated);
    }
    public List<String> titles(String path, String name) throws Exception {
        if (++details == broken) throw new Exception("offline");
        return List.of("one", "two");
    }
    public boolean equivalent(String a, String b) { return false; }

    private InboxTree scan(int id, List<InboxTree.Entry> prev, Set<String> known) throws Exception {
        InboxTree t = new InboxTree();
        t.scan(sha(id), prev, known, this);
        return t;
    }
    void run(int count) throws Exception {
        List<InboxTree.Entry> old = new ArrayList<>();
        for (int i = 0; i < count; i++) old.add(row("2026-12-28-agent-a"+i+".json",2000+i,false));
        trees.put(sha(1), List.of(row("inbox",2,true)));
        trees.put(sha(2), old);
        InboxTree base = scan(1,List.of(),null);
        check(base.names.size()==count && base.found==0);
        Set<String> known = new HashSet<>(base.names);
        check(scan(1,base.entries,known).found==0 && calls==2);
        // Migrating the entire history and rolling it back preserves watch keys.
        trees.put(sha(20),List.of(row("inbox",21,true)));
        trees.put(sha(21),List.of(row("2026",22,true)));
        trees.put(sha(22),List.of(row("12",23,true)));
        trees.put(sha(23),List.of(row("28",24,true)));
        List<InboxTree.Entry> dated=new ArrayList<>();
        for(int i=0;i<count;i++) dated.add(row("agent-a"+i+".json",2000+i,false));
        trees.put(sha(24),dated);
        InboxTree converted=scan(20,base.entries,known);
        check(converted.found==0 && details==0 && new HashSet<>(converted.names).equals(known));
        InboxTree rolledBack=scan(1,converted.entries,new HashSet<>(converted.names));
        check(rolledBack.found==0 && details==0 && new HashSet<>(rolledBack.names).equals(known));
        trees.put(sha(3),List.of(row("inbox",4,true)));
        List<InboxTree.Entry> next = new ArrayList<>(old.subList(1,count));
        next.add(row("2026",5,true));
        next.add(row("2025",8,true));
        trees.put(sha(4),next);
        trees.put(sha(5),List.of(row("12",6,true)));
        trees.put(sha(6),List.of(row("28",7,true)));
        trees.put(sha(7),List.of(row("agent-a0.json",2000,false),row("daily.json",5000,false)));
        trees.put(sha(8),List.of(row("12",9,true)));
        trees.put(sha(9),List.of(row("31",10,true)));
        List<InboxTree.Entry> more = new ArrayList<>();
        for(int i=0;i<14;i++) more.add(row("agent-new-"+i+".json",7000+i,false));
        trees.put(sha(10),more);
        InboxTree partial = new InboxTree();
        broken=13;
        try { partial.scan(sha(3),base.entries,known,this); throw new AssertionError(); }
        catch(Exception e) { check("offline".equals(e.getMessage())); }
        check(partial.found==24 && known.size()==count);
        broken=0; details=0;
        InboxTree now=scan(3,base.entries,known);
        check(details==15 && now.names.size()==count+15 && now.found==30 && now.titles.size()==2);
        trees.put(sha(11),List.of(row("inbox",12,true)));
        List<InboxTree.Entry> both=new ArrayList<>(next);
        both.add(old.get(0));
        trees.put(sha(12),both);
        calls=0;
        InboxTree moved=scan(11,now.entries,new HashSet<>(now.names));
        check(calls==2 && moved.found==0 && moved.names.size()==count+15);
        truncated=true;
        try { scan(11,List.of(),known); throw new AssertionError(); }
        catch(Exception e) { check("incomplete tree".equals(e.getMessage())); }
        truncated=false;
        trees.put(sha(7),List.of(row("agent-a0.json",8181,false)));
        try { scan(11,List.of(),known); throw new AssertionError(); }
        catch(Exception e) { check("report conflict".equals(e.getMessage())); }
        trees.put(sha(11),List.of(row("../inbox",9,false)));
        try { scan(11,List.of(),known); throw new AssertionError(); }
        catch(Exception e) { check("invalid entry".equals(e.getMessage())); }
    }
    public static void main(String[] args) throws Exception {
        for (int i=999;i<=1001;i++) new InboxTreeTest().run(i);
        System.out.println("passed");
    }
}
