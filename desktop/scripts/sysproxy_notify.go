package main

import (
	"os"
	"syscall"
	"unsafe"
)

const (
	INTERNET_OPTION_REFRESH               = 37
	INTERNET_OPTION_SETTINGS_CHANGED      = 39
	INTERNET_OPTION_PER_CONNECTION_OPTION = 75

	INTERNET_PER_CONN_FLAGS        = 1
	INTERNET_PER_CONN_PROXY_SERVER = 2
	INTERNET_PER_CONN_PROXY_BYPASS = 3

	PROXY_TYPE_DIRECT = 0x00000001
	PROXY_TYPE_PROXY  = 0x00000002
)

type internetPerConnOption struct {
	dwOption uint32
	_        uint32
	value    uintptr
}

type internetPerConnOptionList struct {
	dwSize        uint32
	_             uint32
	pszConnection *uint16
	dwOptionCount uint32
	dwOptionError uint32
	pOptions      *internetPerConnOption
}

func main() {
	wininet := syscall.NewLazyDLL("wininet.dll")
	internetSetOption := wininet.NewProc("InternetSetOptionW")

	mode := "notify"
	if len(os.Args) > 1 {
		mode = os.Args[1]
	}

	if mode == "on" && len(os.Args) >= 3 {
		server, _ := syscall.UTF16PtrFromString(os.Args[2])
		bypassStr := "localhost;127.*;10.*;172.16.*;192.168.*;<local>"
		if len(os.Args) >= 4 && os.Args[3] != "" {
			bypassStr = os.Args[3]
		}
		bypass, _ := syscall.UTF16PtrFromString(bypassStr)
		opts := [3]internetPerConnOption{
			{dwOption: INTERNET_PER_CONN_FLAGS, value: PROXY_TYPE_DIRECT | PROXY_TYPE_PROXY},
			{dwOption: INTERNET_PER_CONN_PROXY_SERVER, value: uintptr(unsafe.Pointer(server))},
			{dwOption: INTERNET_PER_CONN_PROXY_BYPASS, value: uintptr(unsafe.Pointer(bypass))},
		}
		list := internetPerConnOptionList{
			dwSize:        uint32(unsafe.Sizeof(internetPerConnOptionList{})),
			dwOptionCount: 3,
			pOptions:      &opts[0],
		}
		internetSetOption.Call(0, INTERNET_OPTION_PER_CONNECTION_OPTION, uintptr(unsafe.Pointer(&list)), uintptr(list.dwSize))
	} else if mode == "off" {
		opts := [1]internetPerConnOption{
			{dwOption: INTERNET_PER_CONN_FLAGS, value: PROXY_TYPE_DIRECT},
		}
		list := internetPerConnOptionList{
			dwSize:        uint32(unsafe.Sizeof(internetPerConnOptionList{})),
			dwOptionCount: 1,
			pOptions:      &opts[0],
		}
		internetSetOption.Call(0, INTERNET_OPTION_PER_CONNECTION_OPTION, uintptr(unsafe.Pointer(&list)), uintptr(list.dwSize))
	}

	internetSetOption.Call(0, INTERNET_OPTION_SETTINGS_CHANGED, 0, 0)
	internetSetOption.Call(0, INTERNET_OPTION_REFRESH, 0, 0)
}
