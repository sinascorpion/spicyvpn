package main

import (
    "fmt"
    "os"
    "time"
    "github.com/armanlife/arman-vpn-client/core/mobile"
)

func main() {
    if len(os.Args) != 3 { os.Exit(2) }
    if err := mobile.Start(os.Args[1], os.Args[2] == "connect"); err != nil {
        fmt.Fprintln(os.Stderr, err)
        os.Exit(1)
    }
    defer mobile.Stop()
    var dashboard, proxy string
    for mobile.Running() {
        if addr := mobile.DashboardAddress(); addr != "" && dashboard != addr {
            dashboard = addr
            fmt.Println("dashboard", addr)
        }
        if addr := mobile.ProxyAddress(); addr != "" && proxy != addr {
            proxy = addr
            fmt.Println("proxy", addr)
        }
        time.Sleep(250*time.Millisecond)
    }
}
